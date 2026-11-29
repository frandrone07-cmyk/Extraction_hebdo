// Diapositives « en direct » du mode TV : qualité des données et indicateurs FARS, lues dans DHIS2 (lecture seule,
// via le serveur intermédiaire) avec les filtres enregistrés de l'utilisateur. Sokhna Ci les commente ensuite
// avec les vrais chiffres (dialogueDiapoLive). Aucune valeur n'est inventée : sans réponse DHIS2, la diapositive
// affiche « Donnée non disponible ».
import { lireDhis2 } from "./dhis2-client.js";
import { grapheBarres, grapheBarresGroupees } from "./charts.js";
import { libellePeriode, periodesDhis2, resumeFiltres } from "./filtres-globaux.js";
import { erreurHtml, filtresCourants, lignesAnalytics, metadonnees, NON_DISPONIBLE, nombre, statutTaux } from "./pages-live.js";
import { dimensionMetriques, tauxMoyens } from "./qualite-calculs.js";
import { statutCible } from "./fars-calculs.js";
import { formulairesSuivis, indicateursSuivis } from "./suivi-local.js";
import { E, T, segment } from "./sokhnaci-dialogue.js";

export const DIAPOS_LIVE = ["qualite", "fars"];
const DUREE_CACHE = 10 * 60 * 1000;
const cache = new Map();
const pourcent = (v) => (v === null || v === undefined ? NON_DISPONIBLE : `${nombre(v)} %`);
const arrondi = (v) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);
const periodeTexte = (p) => (p.length ? `${libellePeriode(p[0])}${p.length > 1 ? ` à ${libellePeriode(p.at(-1))}` : ""}` : "");

function memo(cle, fabrique) {
  const c = cache.get(cle);
  if (c && Date.now() - c.t < DUREE_CACHE) return c.p;
  const p = fabrique().catch((e) => { cache.delete(cle); throw e; });
  cache.set(cle, { t: Date.now(), p });
  return p;
}

// ---------------------------------------------------------------- données
function donneesQualite() {
  const etat = filtresCourants();
  const formulaires = formulairesSuivis();
  const periodes = periodesDhis2(etat);
  return memo(`q|${JSON.stringify(etat)}|${formulaires.map((f) => f.uid)}`, async () => {
    if (!formulaires.length || !periodes.length) return { etat, periodes, synthese: [], moyens: tauxMoyens([]) };
    const meta = await metadonnees();
    const ou = etat.unites.length ? `ou:${etat.unites.join(";")}` : `ou:${meta.racine.id}`;
    const r = await lireDhis2("analytics.json", { dimension: dimensionMetriques(formulaires), filter: [`pe:${periodes.join(";")}`, ou], skipMeta: "true" });
    const valeurs = new Map(lignesAnalytics(r.donnees).map((l) => [l.dx, l.valeur]));
    const synthese = formulaires.map((f) => {
      const attendus = valeurs.get(`${f.uid}.EXPECTED_REPORTS`) ?? null;
      const recus = valeurs.get(`${f.uid}.ACTUAL_REPORTS`) ?? (attendus ? 0 : null);
      const aTemps = valeurs.get(`${f.uid}.ACTUAL_REPORTS_ON_TIME`) ?? (attendus ? 0 : null);
      return { formulaire: f.nom, formulaireUid: f.uid, attendus, recus, aTemps,
        completude: attendus ? arrondi((recus / attendus) * 100) : null,
        promptitude: attendus ? arrondi((aTemps / attendus) * 100) : null,
        manquants: attendus ? Math.max(0, attendus - recus) : null };
    }).filter((s) => s.attendus);
    return { etat, periodes, synthese, moyens: tauxMoyens(synthese), misAJour: r.misAJour };
  });
}

function donneesFars() {
  const etat = filtresCourants();
  const periodes = periodesDhis2(etat);
  const indicateurs = indicateursSuivis().filter((i) => i.uid);
  return memo(`f|${JSON.stringify(etat)}|${indicateurs.map((i) => i.uid)}`, async () => {
    if (!indicateurs.length || !periodes.length) return { etat, periodes, lignes: [] };
    const meta = await metadonnees();
    const ou = etat.unites.length ? `ou:${etat.unites.join(";")}` : `ou:${meta.racine.id}`;
    const r = await lireDhis2("analytics.json", { dimension: `dx:${indicateurs.map((i) => i.uid).join(";")}`, filter: [`pe:${periodes.join(";")}`, ou], skipMeta: "true" });
    const valeurs = new Map(lignesAnalytics(r.donnees).map((l) => [l.dx, arrondi(l.valeur)]));
    const lignes = indicateurs.map((i) => {
      const valeur = valeurs.get(i.uid) ?? null;
      const statut = statutCible(valeur, i.cible, i.sens);
      const progres = valeur === null || !i.cible ? null : i.sens === "bas" ? (valeur <= 0 ? 100 : (i.cible / valeur) * 100) : (valeur / i.cible) * 100;
      return { ...i, valeur, statut, progres: progres === null ? null : Math.round(progres) };
    });
    return { etat, periodes, lignes, misAJour: r.misAJour };
  });
}

// ---------------------------------------------------------------- diapositives
const kpi = (titre, valeur, classe = "") => `<article><span>${titre}</span><strong class="${classe}">${valeur}</strong></article>`;

export function diapoLiveHtml(id) {
  const tete = id === "qualite"
    ? `<span class="eyebrow">QUALITÉ DES DONNÉES · DHIS2 EN DIRECT</span><h1>Complétude et promptitude</h1>`
    : `<span class="eyebrow">INDICATEURS FARS · DHIS2 EN DIRECT</span><h1>Où en sont les indicateurs ?</h1>`;
  return `<div class="tv-slide-head">${tete}<p id="tv-live-sous-titre">Lecture de DHIS2…</p></div>
    <div class="tv-live">
      <div class="tv-live-donnees" id="tv-live-${id}"><p class="live-chargement">Lecture des données DHIS2 en direct…</p></div>
      <div class="tv-sna-hote tv-live-hote" id="tv-sna-hote"></div>
    </div>`;
}

export async function dessinerDiapoLive(id) {
  const zone = document.getElementById(`tv-live-${id}`);
  if (!zone) return;
  try {
    if (id === "qualite") {
      const d = await donneesQualite();
      if (!zone.isConnected) return;
      document.getElementById("tv-live-sous-titre").textContent = `${resumeFiltres(d.etat)} · ${periodeTexte(d.periodes)}`;
      if (!d.synthese.length) { zone.innerHTML = `<p class="live-nd">${NON_DISPONIBLE}</p>`; return; }
      const manquants = d.synthese.reduce((a, s) => a + (s.manquants ?? 0), 0);
      const tries = [...d.synthese].sort((a, b) => (a.completude ?? 0) - (b.completude ?? 0));
      zone.innerHTML = `<div class="tv-kpis">${kpi("Complétude moyenne", pourcent(d.moyens.completude), statutTaux(d.moyens.completude))}${kpi("Promptitude moyenne", pourcent(d.moyens.promptitude), statutTaux(d.moyens.promptitude))}${kpi("Rapports manquants", nombre(manquants, 0), manquants ? "critique" : "conforme")}${kpi("Formulaires suivis", String(d.synthese.length))}</div>
        <article class="card tv-chart-card"><h2>Par formulaire : complétude et promptitude</h2><div class="chartbox tv-live-graphe" style="height:${Math.max(300, tries.length * 30 + 70)}px"><canvas id="tv-chart-qualite"></canvas></div></article>`;
      grapheBarresGroupees("tv-chart-qualite", tries.map((s) => s.formulaire), [{ label: "Complétude", data: tries.map((s) => s.completude) }, { label: "Promptitude", data: tries.map((s) => s.promptitude) }], { horizontal: true, pourcent: true });
      return;
    }
    const d = await donneesFars();
    if (!zone.isConnected) return;
    document.getElementById("tv-live-sous-titre").textContent = `${resumeFiltres(d.etat)} · ${periodeTexte(d.periodes)}`;
    const mesures = d.lignes.filter((l) => l.statut !== "inconnu");
    if (!mesures.length) { zone.innerHTML = `<p class="live-nd">${NON_DISPONIBLE}</p>`; return; }
    const n = (s) => mesures.filter((l) => l.statut === s).length;
    const loin = [...mesures].filter((l) => l.progres !== null).sort((a, b) => a.progres - b.progres).slice(0, 12);
    zone.innerHTML = `<div class="tv-kpis">${kpi("Cible atteinte", `${n("conforme")} / ${mesures.length}`, "conforme")}${kpi("Proches de la cible", String(n("surveiller")), "surveiller")}${kpi("Loin de la cible", String(n("critique")), "critique")}${kpi("Sans donnée", String(d.lignes.length - mesures.length))}</div>
      <article class="card tv-chart-card"><h2>Les ${loin.length} indicateurs les plus éloignés de leur cible (en % de la cible ; 100 = cible atteinte)</h2><div class="chartbox tv-live-graphe" style="height:${Math.max(300, loin.length * 30 + 70)}px"><canvas id="tv-chart-fars"></canvas></div></article>`;
    const couleur = (v) => { const l = loin.find((x) => x.progres === v); const s = l?.statut || "inconnu"; return getComputedStyle(document.documentElement).getPropertyValue(`--${s === "inconnu" ? "primary" : s}`).trim() || "#087f5b"; };
    grapheBarres("tv-chart-fars", loin.map((l) => `${l.programme} · ${l.nom}`.slice(0, 70)), loin.map((l) => Math.min(150, l.progres)), { horizontal: true, pourcent: false, etiquettes: true, couleurParValeur: couleur, cible: 100, libelleCible: "Cible", nomValeur: "% de la cible" });
  } catch (erreur) { if (zone.isConnected) zone.innerHTML = erreurHtml(erreur); }
}

// ---------------------------------------------------------------- commentaire de Sokhna Ci
export async function dialogueDiapoLive(id) {
  try {
    if (id === "qualite") {
      const d = await donneesQualite();
      if (!d.synthese.length) return { emotion: "neutre", segments: [segment("Je n’ai pas reçu de données de qualité pour cette sélection.", "geste_ouvert")] };
      const tries = [...d.synthese].filter((s) => s.completude !== null).sort((a, b) => a.completude - b.completude);
      const manquants = d.synthese.reduce((a, s) => a + (s.manquants ?? 0), 0);
      const c = d.moyens.completude;
      const segments = [
        segment(`Passons à la qualité des données, sur ${periodeTexte(d.periodes)}.`, "pointer_ecran"),
        segment(`La complétude moyenne des ${E(d.synthese.length)} formulaires est de ${T(c)}, et la promptitude de ${T(d.moyens.promptitude)}.`, c !== null && c < 70 ? "geste_rassurant" : "geste_ouvert"),
      ];
      if (tries.length > 1) segments.push(segment(`Le formulaire le plus en retard est « ${tries[0].formulaire} », à ${T(tries[0].completude)} ; le mieux suivi est « ${tries.at(-1).formulaire} », à ${T(tries.at(-1).completude)}.`, "balance_mains"));
      if (manquants) segments.push(segment(`Au total, ${E(manquants)} rapports attendus ne sont pas encore arrivés : je vous conseille de relancer en priorité les formulaires en rouge.`, "doigt_leve"));
      return { emotion: c !== null && c < 70 ? "preoccupee" : "encourageante", segments };
    }
    const d = await donneesFars();
    const mesures = d.lignes.filter((l) => l.statut !== "inconnu");
    if (!mesures.length) return { emotion: "neutre", segments: [segment("Aucun indicateur FARS n’a de valeur pour cette sélection.", "geste_ouvert")] };
    const atteints = mesures.filter((l) => l.statut === "conforme");
    const loin = [...mesures].filter((l) => l.progres !== null).sort((a, b) => a.progres - b.progres);
    const segments = [
      segment(`Voyons les indicateurs FARS, sur ${periodeTexte(d.periodes)}.`, "pointer_ecran"),
      segment(`${E(atteints.length)} indicateurs sur ${E(mesures.length)} atteignent leur cible.`, atteints.length / mesures.length >= 0.6 ? "pouce_leve" : "geste_rassurant"),
    ];
    if (loin.length) segments.push(segment(`Les plus éloignés de la cible : ${loin.slice(0, 3).map((l) => `${l.nom}, à ${nombre(l.valeur)} pour une cible de ${nombre(l.cible)}`).join(" ; ")}.`, "doigt_leve"));
    if (atteints.length) segments.push(segment(`Bravo pour ${atteints.slice(0, 2).map((l) => l.nom).join(" et ")}, qui ont atteint leur cible.`, "pouce_leve"));
    return { emotion: atteints.length / mesures.length >= 0.6 ? "souriante" : "preoccupee", segments };
  } catch {
    return { emotion: "neutre", segments: [segment("Je n’arrive pas à joindre DHIS2 pour le moment ; la diapositive affichera les chiffres dès qu’ils seront disponibles.", "geste_ouvert")] };
  }
}
