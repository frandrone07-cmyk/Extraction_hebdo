// Page « Indicateurs FARS » — « Situation des indicateurs de performance » sur le modèle du canevas de revue :
// Programme | Indicateur | Cible | Réalisation | Écart | Statut, regroupés par programme. Liste par défaut issue du
// canevas ; chacun peut ajouter, associer ou retirer des indicateurs (choix gardé dans son navigateur).
// Toutes les valeurs viennent de /api/analytics (dx / pe / ou) via le serveur intermédiaire ; rien n'est inventé.
import { lireDhis2 } from "./dhis2-client.js";
import { grapheBarres, grapheBarresGroupees, grapheLigne, PALETTES_SERIES } from "./charts.js";
import { dimensionOu, libellePeriode, NIVEAUX, periodePrecedente, periodesDhis2, resumeFiltres } from "./filtres-globaux.js";
import {
  anneesDisponibles, barreFiltres, boutonsExport, chargementHtml, echapper, enteteMiseAJour, erreurHtml, exporterCsv,
  exporterXlsx, filtresCourants, lignesAnalytics, memoriser, metadonnees, NON_DISPONIBLE, nombre,
} from "./pages-live.js";
import { appliquerRealisation, categoriesDisponibles, elementsDeLExpression, statutCible, tableauIndicateurs } from "./fars-calculs.js";
import { ouvrirAjoutIndicateur } from "./fars-config.js";
import { PROGRAMMES_ORDRE } from "./fars-defaut.js";
import { barreCellule, brancherTableaux, sectionsEnTiroir, carteChiffre, faireCommenter, miniCourbe, pucesStatut, rechercheTableau } from "./live-ui.js";
import { commentaireFars } from "./sokhnaci-direct.js";
import { enregistrerIndicateurs, indicateursPersonnalises, indicateursSuivis, reinitialiserIndicateurs } from "./suivi-local.js";

const TOUS = "Tous les programmes";
let programmeChoisi = TOUS;
let focus = null;
let generation = 0;
let dernier = null;
let comparerPar = null; // « region » ou « district » ; null = selon le niveau des filtres
let presentation = "total"; // « total » : toute la période ; « mois » : mois par mois
let indicateursEvolution = []; // indicateurs cochés pour comparer leur évolution (vide = indicateur analysé)
const MAX_EVOLUTION = 6;
// Évolution : que compare-t-on (indicateurs, régions, districts), à quel pas (mois, trimestre, année), et comment
// (courbes ou histogramme). Pour régions / districts, un seul indicateur à la fois.
function paletteFarsInitiale() {
  try {
    const id = localStorage.getItem("fars-palette-series");
    return PALETTES_SERIES.some((p) => p.id === id) ? id : "nature";
  } catch { return "nature"; }
}
const evol = { comparer: "indicateurs", pas: "mois", type: "barres", indicateur: null, palette: paletteFarsInitiale() };
let evolutionPar = "ensemble"; // analyse détaillée : « ensemble » (toute la sélection) ou « unites » (une courbe par unité)

export function dernieresDonneesFars() { return dernier; }

const valeurCellule = (v, dec = 1) => (v === null || v === undefined ? `<td class="live-nd">${NON_DISPONIBLE}</td>` : `<td>${nombre(v, dec)}</td>`);
const libelleStatut = (t) => (!t.uid ? "À associer" : t.valeur === null || t.valeur === undefined ? "Non disponible" : LIBELLE_STATUT[t.statut]);
const LIBELLE_STATUT = { conforme: "Cible atteinte", surveiller: "Proche de la cible", critique: "Loin de la cible", inconnu: "Sans cible" };

function programmesOrdonnes(indicateurs) {
  const presents = [...new Set(indicateurs.map((i) => i.programme))];
  return [...PROGRAMMES_ORDRE.filter((p) => presents.includes(p)), ...presents.filter((p) => !PROGRAMMES_ORDRE.includes(p))];
}

export function renderFars() {
  return `<div class="page-stack">
    <div class="section-intro"><div><p class="eyebrow">DHIS2 · TEMPS RÉEL</p><h2>Indicateurs FARS — situation des indicateurs de performance</h2><p>Cible, réalisation sur la période choisie, écart et statut, par programme. Ajoutez ou retirez des indicateurs à tout moment.</p></div></div>
    <section id="fars-live" class="qualite-live" aria-label="Indicateurs FARS en temps réel (DHIS2)"></section>
  </div>`;
}
export function apresRenduFars() { monterFars(document.getElementById("fars-live")); }

export function monterFars(racine) {
  if (!racine) return;
  racine.innerHTML = `<div id="fa-filtres"></div><div id="fa-corps">${chargementHtml()}</div>`;
  racine.addEventListener("click", (e) => surClic(e, racine));
  racine.addEventListener("change", (e) => surChangement(e, racine));
  racine.addEventListener("input", (e) => {
    if (!e.target.classList?.contains("fa-evol-filtre")) return;
    const q = sansAccents(e.target.value.trim());
    e.target.closest(".fa-evol-liste").querySelectorAll("label[data-nom]").forEach((l) => { l.hidden = Boolean(q) && !l.dataset.nom.includes(q); });
  });
  brancherTableaux(racine);
  racine.addEventListener("keydown", (e) => {
    const ligne = e.target.closest?.("tr[data-focus]");
    if (ligne && e.target === ligne && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); choisirFocus(ligne.dataset.focus); }
  });
  charger(racine);
}

// Catégories de désagrégation propres à chaque indicateur (via les éléments de données de ses expressions).
function categoriesParIndicateur(uids) {
  return memoriser(`fars-cat-${uids.join(",")}`, async () => {
    const parInd = new Map();
    for (let i = 0; i < uids.length; i += 60) {
      const r = await lireDhis2("indicators.json", { filter: `id:in:[${uids.slice(i, i + 60).join(",")}]`, fields: "id,numerator,denominator", paging: "false" });
      for (const ind of r.donnees?.indicators || []) parInd.set(ind.id, elementsDeLExpression(ind.numerator, ind.denominator));
    }
    const tous = [...new Set([...parInd.values()].flat())];
    const des = new Map();
    for (let i = 0; i < tous.length; i += 100) {
      const d = await lireDhis2("dataElements.json", { filter: `id:in:[${tous.slice(i, i + 100).join(",")}]`, fields: "id,categoryCombo[categories[id,displayName,categoryOptions[id,displayName]]]", paging: "false" });
      for (const de of d.donnees?.dataElements || []) des.set(de.id, de);
    }
    return new Map([...parInd].map(([uid, liste]) => [uid, categoriesDisponibles(liste.map((id) => des.get(id)).filter(Boolean))]));
  });
}

// Trimestres DHIS2 (2026Q1…) couvrant des périodes mensuelles (202601…) ; vide si la sélection n'est pas mensuelle.
export function trimestresCouvrant(periodes) {
  if (!periodes.every((p) => /^\d{6}$/.test(p))) return [];
  return [...new Set(periodes.map((p) => `${p.slice(0, 4)}Q${Math.ceil(Number(p.slice(4)) / 3)}`))];
}

const ouDeLaSelection = (etat, meta) => (etat.unites.length ? `ou:${etat.unites.join(";")}` : `ou:${meta.racine.id}`);

async function charger(racine, { actualiser = false } = {}) {
  const ma = ++generation;
  const corps = racine.querySelector("#fa-corps");
  corps.innerHTML = chargementHtml();
  let meta;
  try { meta = await metadonnees({ actualiser }); } catch (erreur) {
    if (ma !== generation) return;
    racine.querySelector("#fa-filtres").innerHTML = "";
    corps.innerHTML = `${erreurHtml(erreur)}<p><button type="button" class="live-actualiser" data-action="actualiser">↻ Réessayer</button></p>`;
    dernier = null;
    return;
  }
  const indicateurs = indicateursSuivis();
  const associes = indicateurs.filter((i) => i.uid);
  const [annees, categories] = await Promise.all([
    anneesDisponibles(meta).catch(() => [new Date().getFullYear()]),
    associes.length ? categoriesParIndicateur(associes.map((i) => i.uid)).catch(() => new Map()) : Promise.resolve(new Map()),
  ]);
  if (ma !== generation || !racine.isConnected) return;
  const toutesCategories = [...new Map([...categories.values()].flat().map((c) => [c.id, c])).values()];
  const etat = filtresCourants();
  barreFiltres(racine.querySelector("#fa-filtres"), etat, { annees, unites: { region: meta.regions, district: meta.districts }, categories: toutesCategories }, () => charger(racine), { forcer: actualiser });

  const listeProgrammes = programmesOrdonnes(indicateurs);
  if (programmeChoisi !== TOUS && !listeProgrammes.includes(programmeChoisi)) programmeChoisi = TOUS;
  const visibles = indicateurs.filter((i) => programmeChoisi === TOUS || i.programme === programmeChoisi);
  const visiblesAssocies = visibles.filter((i) => i.uid);

  const outils = `<div class="fa-choix">
      <label class="fg-champ">Programme <select data-fa="programme">${[TOUS, ...listeProgrammes].map((p) => `<option ${p === programmeChoisi ? "selected" : ""}>${echapper(p)}</option>`).join("")}</select></label>
      <button type="button" class="live-actualiser" data-action="ajouter">＋ Ajouter un indicateur</button>
      ${indicateursPersonnalises() ? `<button type="button" class="fg-lien" data-action="defaut">Rétablir la liste par défaut du canevas</button>` : ""}
      <span class="note">${indicateurs.length} indicateur${indicateurs.length > 1 ? "s" : ""} suivi${indicateurs.length > 1 ? "s" : ""}${indicateurs.length - associes.length ? `, dont ${indicateurs.length - associes.length} à associer à DHIS2` : ""}.</span></div>`;
  const periodes = periodesDhis2(etat);
  if (!periodes.length) {
    corps.innerHTML = `${outils}<p class="live-erreur" role="status">Aucune période sélectionnée : cochez au moins une année et un mois (les périodes futures sont exclues).</p>`;
    return;
  }
  try {
    let tableau = [];
    let misAJour = new Date().toISOString();
    if (visiblesAssocies.length) {
      const dx = `dx:${visiblesAssocies.map((i) => i.uid).join(";")}`;
      const ou = ouDeLaSelection(etat, meta);
      const avecPrecedente = [...new Set([...periodes, periodePrecedente(periodes[0])].filter(Boolean))].sort();
      const [agrege, detail] = await Promise.all([
        lireDhis2("analytics.json", { dimension: dx, filter: [`pe:${periodes.join(";")}`, ou], includeNumDen: "true", skipMeta: "true" }, { actualiser }),
        lireDhis2("analytics.json", { dimension: [dx, `pe:${avecPrecedente.join(";")}`], filter: ou, skipMeta: "true" }, { actualiser }),
      ]);
      if (ma !== generation || !racine.isConnected) return;
      tableau = appliquerRealisation(tableauIndicateurs(lignesAnalytics(detail.donnees), visiblesAssocies, periodes, {}, periodePrecedente), lignesAnalytics(agrege.donnees));
      misAJour = agrege.misAJour;
      // Indicateurs de rapports trimestriels (ex. tuberculose, lèpre) : rien au mois près, on relit DHIS2 sur les
      // trimestres qui couvrent les mois choisis.
      const sansValeur = tableau.filter((t) => t.valeur === null);
      const trimestres = trimestresCouvrant(periodes);
      if (sansValeur.length && trimestres.length) {
        const r = await lireDhis2("analytics.json", { dimension: `dx:${sansValeur.map((t) => t.uid).join(";")}`, filter: [`pe:${trimestres.join(";")}`, ou], includeNumDen: "true", skipMeta: "true" }, { actualiser });
        if (ma !== generation || !racine.isConnected) return;
        const trimestriels = new Map(appliquerRealisation(sansValeur, lignesAnalytics(r.donnees)).filter((t) => t.valeur !== null).map((t) => [t.uid, { ...t, trimestriel: true }]));
        tableau = tableau.map((t) => trimestriels.get(t.uid) || t);
      }
    }
    const parId = new Map(tableau.map((t) => [t.uid, t]));
    const lignes = visibles.map((i) => (i.uid && parId.get(i.uid)) || { ...i, valeur: null, ecart: null, numerateur: null, denominateur: null, variation: { sens: null }, statut: "inconnu", serie: [] });
    if (!lignes.some((t) => t.uid && t.uid === focus)) focus = (lignes.find((t) => t.uid && t.valeur !== null) || lignes.find((t) => t.uid))?.uid || null;
    dernier = { meta, etat, periodes, tableau: lignes, programme: programmeChoisi, misAJour, categories };
    corps.innerHTML = rendu(dernier, outils);
    sectionsEnTiroir(corps, "fars");
    majLecture(dernier);
    dessinerEvolutions(dernier);
    dessinerEvolution(dernier, ma);
    dessinerComparaison(dernier, ma);
    dessinerDesagregation(dernier, ma);
  } catch (erreur) {
    if (ma !== generation) return;
    corps.innerHTML = `${outils}${erreurHtml(erreur)}<p><button type="button" class="live-actualiser" data-action="actualiser">↻ Réessayer</button></p>`;
    dernier = null;
  }
}

function libelleCible(t) {
  if (t.cible === null || t.cible === undefined) return "—";
  return `${t.sens === "bas" ? "≤ " : "≥ "}${nombre(t.cible)}`;
}

function rendu(d, outils) {
  const associes = d.tableau.filter((t) => t.uid);
  const ind = associes.find((t) => t.uid === focus) || associes[0];
  const periodeTexte = `${libellePeriode(d.periodes[0])}${d.periodes.length > 1 ? ` à ${libellePeriode(d.periodes.at(-1))}` : ""}`;
  const groupes = programmesOrdonnes(d.tableau).map((p) => [p, d.tableau.filter((t) => t.programme === p)]);
  const lignesHtml = groupes.map(([programme, items]) => items.map((t, n) => `<tr data-id="${echapper(t.id)}" data-groupe="${echapper(programme)}" data-statut="${statutLigne(t)}"${t.uid ? ` data-focus="${t.uid}" tabindex="0" title="Cliquer pour analyser cet indicateur"` : ""} class="${t.uid && t.uid === focus ? "fa-ligne-active" : ""}">
      ${n === 0 ? `<th scope="rowgroup" rowspan="${items.length}" class="fa-programme" data-entete-groupe>${echapper(programme)}</th>` : ""}
      <td>${echapper(t.nom)}${t.uid ? "" : ` <span class="status-chip inconnu">à associer</span>`}</td>
      <td>${libelleCible(t)}</td>
      ${t.uid ? (t.valeur === null ? `<td class="live-nd">${NON_DISPONIBLE}</td>` : `<td class="fa-realisation">${barreCellule(progresCible(t), t.statut, { libelle: `${nombre(t.valeur)}${t.trimestriel ? ` <small class="note" title="Rapport trimestriel : valeur calculée sur les trimestres couvrant la période">(trim.)</small>` : ""}` })}</td>`) : `<td class="live-nd">${NON_DISPONIBLE}</td>`}
      ${t.ecart === null || t.ecart === undefined ? `<td class="live-nd">—</td>` : `<td>${t.ecart > 0 ? "+" : ""}${nombre(t.ecart)}</td>`}
      ${t.uid ? valeurCellule(t.numerateur, 0) : "<td>—</td>"}${t.uid ? valeurCellule(t.denominateur, 0) : "<td>—</td>"}
      <td class="fa-tendance">${t.uid ? miniCourbe(t.serie, { cible: t.cible }) : ""}${t.variation?.sens ? `<span class="fa-variation ${t.variation.sens}" title="Dernier mois par rapport au précédent">${t.variation.fleche} ${t.variation.ecart > 0 ? "+" : ""}${nombre(t.variation.ecart)}</span>` : t.uid ? "" : "—"}</td>
      <td><span class="status-chip ${t.statut}">${libelleStatut(t)}</span></td>
      <td class="fa-actions">${t.uid ? "" : `<button type="button" data-associer="${echapper(t.id)}">Associer</button>`}<button type="button" data-retirer="${echapper(t.id)}" aria-label="Retirer ${echapper(t.nom)} du suivi">Retirer</button></td>
    </tr>`).join("")).join("");
  const n = (s) => d.tableau.filter((t) => statutLigne(t) === s).length;
  const mesures = n("conforme") + n("surveiller") + n("critique");
  const part = mesures ? (n("conforme") / mesures) * 100 : null;
  const chiffres = `<section class="grid grid-kpi lv-kpis" aria-label="Chiffres clés des indicateurs FARS">
    ${carteChiffre({ titre: "Cible atteinte", valeur: mesures ? `${n("conforme")} <small>/ ${mesures}</small>` : NON_DISPONIBLE, note: part === null ? "Aucune valeur mesurée" : `${nombre(part, 0)} % des indicateurs mesurés`, statut: part === null ? "inconnu" : part >= 60 ? "conforme" : part >= 35 ? "surveiller" : "critique", pourJauge: part })}
    ${carteChiffre({ titre: "Proches de la cible", valeur: String(n("surveiller")), note: "au moins 80 % de la cible", statut: "surveiller", icone: "◐" })}
    ${carteChiffre({ titre: "Loin de la cible", valeur: String(n("critique")), note: "à accompagner en priorité", statut: n("critique") ? "critique" : "conforme", icone: "▼" })}
    ${carteChiffre({ titre: "Sans donnée", valeur: String(n("nd")), note: `dont ${d.tableau.filter((t) => !t.uid).length} à associer à DHIS2`, statut: "inconnu", icone: "?" })}
  </section>`;
  const puces = pucesStatut("fars", [["tous", "Tous", d.tableau.length], ["conforme", "Cible atteinte", n("conforme")], ["surveiller", "Proches", n("surveiller")], ["critique", "Loin", n("critique")], ["nd", "Sans donnée", n("nd")], ["sanscible", "Sans cible", n("sanscible")]].filter(([s, , x]) => s === "tous" || x));
  return `${enteteMiseAJour(d.misAJour)}${outils}
    <p class="note">Sélection : ${echapper(resumeFiltres(d.etat))}. Réalisation calculée par DHIS2 sur toute la période choisie (${echapper(periodeTexte)}). Statut : vert si la cible est atteinte, jaune si proche (au moins 80 % de la cible, ou au plus 125 % pour une cible maximale « ≤ »), rouge sinon.</p>
    ${chiffres}
    <section class="card"><div class="card-head"><div><h2>Situation des indicateurs de performance${d.programme === TOUS ? "" : ` — ${echapper(d.programme)}`}</h2><p class="card-subtitle">${echapper(periodeTexte)} · cliquez sur une ligne pour l’analyser.</p></div><div class="ql-outils">${rechercheTableau("fars", "Rechercher un indicateur…")}${boutonsExport("fars")}</div></div>
      ${puces}
      <div class="table-scroll"><table id="fa-tableau" class="fa-tableau" data-table="fars"><thead><tr><th>Programme</th><th>Indicateur</th><th>Cible</th><th>Réalisation</th><th>Écart</th><th>Numérateur</th><th>Dénominateur</th><th>Tendance</th><th>Statut</th><th><span class="fa-actions-titre">Suivi</span></th></tr></thead><tbody>
      ${lignesHtml || `<tr><td colspan="10" class="note">Aucun indicateur suivi : cliquez sur « Ajouter un indicateur ».</td></tr>`}
      </tbody></table></div></section>
    ${associes.length ? `<section class="card" id="fa-evolutions"><div class="card-head"><div><h2>Évolution des indicateurs</h2><p class="card-subtitle">Choisissez quoi comparer, le pas de temps et le type de graphique. Les années de vos filtres sont toujours distinguées par une couleur.</p></div></div>
      <div class="fa-evol-barre">${barreEvolution(d)}</div>
      <div id="fa-evol-corps"></div></section>` : ""}
    ${ind ? `<section class="card" id="fa-analyse"><div class="card-head"><div><h2>Analyse détaillée</h2><p class="card-subtitle">Indicateur : <select data-fa="focus" aria-label="Indicateur analysé">${associes.map((t) => `<option value="${t.uid}" ${t.uid === ind.uid ? "selected" : ""}>${echapper(t.programme)} · ${echapper(t.nom)}</option>`).join("")}</select></p></div></div>
      <div class="fa-comp-tete"><h3 class="ql-sous-titre">Évolution par période</h3><div class="fa-comp-outils"><span class="segmented" role="group" aria-label="Évolution de l’ensemble ou par unité">${[["ensemble", "Toute la sélection"], ["unites", "Par région / district"]].map(([k, v]) => `<button type="button" data-evol-par="${k}" aria-pressed="${evolutionPar === k}">${v}</button>`).join("")}</span></div></div>
      <p class="note fa-comp-lecture" id="fa-evolution-lecture"></p><div class="chartbox fa-evol-grande"><canvas id="fa-evolution" role="img" aria-label="Évolution de l’indicateur par période"></canvas></div>
      <div class="fa-comp-tete"><h3 class="ql-sous-titre">Comparaison géographique (${echapper(periodeTexte)})</h3>${outilsComparaison(d)}</div><div id="fa-comparaison">${chargementHtml()}</div>
      <h3 class="ql-sous-titre">Désagrégation</h3><div id="fa-desagregation">${chargementHtml()}</div></section>` : ""}`;
}

// Statut d'une ligne pour les filtres : statut de cible, ou « nd » (pas de valeur / à associer), « sanscible ».
function statutLigne(t) {
  if (!t.uid || t.valeur === null || t.valeur === undefined) return "nd";
  if (t.cible === null || t.cible === undefined) return "sanscible";
  return t.statut;
}
// Avancement vers la cible en % (100 = cible atteinte) ; pour une cible maximale « ≤ », cible / valeur.
function progresCible(t) {
  if (t.cible === null || t.cible === undefined || t.valeur === null) return 100;
  if (t.sens === "bas") return t.valeur <= 0 ? 100 : (t.cible / t.valeur) * 100;
  return t.cible ? (t.valeur / t.cible) * 100 : 100;
}

function cleCommentaire(d) { return `fars|${d.periodes.join(",")}|${d.etat.niveau}|${d.etat.unites.join(",")}|${d.programme}|${d.tableau.map((t) => t.id).join(",")}`; }
// Commentaire vocal automatique de Sokhna Ci (une fois par sélection ; pas de carte affichée sur la page).
function majLecture(d) {
  if (document.getElementById("fars-live")?.offsetParent !== null) faireCommenter(cleCommentaire(d), commentaireFars(d));
}

function choisirFocus(uid) {
  if (!dernier || !uid) return;
  focus = uid;
  document.querySelectorAll("#fa-tableau tr[data-focus]").forEach((tr) => tr.classList.toggle("fa-ligne-active", tr.dataset.focus === uid));
  const select = document.querySelector('[data-fa="focus"]');
  if (select) select.value = uid;
  const ma = generation;
  dessinerEvolution(dernier, ma); dessinerComparaison(dernier, ma); dessinerDesagregation(dernier, ma); suivreFocusEvolution();
  document.getElementById("fa-analyse")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function indicateurFocus(d) { const a = d.tableau.filter((t) => t.uid); return a.find((t) => t.uid === focus) || a[0]; }

// ---------------------------------------------------------------- évolution comparée des indicateurs
const sansAnnee = (pe) => libellePeriode(pe).replace(/\s*\d{4}$/, "");
function uidsEvolution(d) {
  const associes = d.tableau.filter((t) => t.uid);
  const choisis = indicateursEvolution.filter((u) => associes.some((t) => t.uid === u));
  return choisis.length ? choisis : [indicateurFocus(d)?.uid].filter(Boolean);
}
function indicateurUnites(d) {
  const associes = d.tableau.filter((t) => t.uid);
  return associes.find((t) => t.uid === evol.indicateur) || indicateurFocus(d);
}
function choixIndicateursEvolution(d) {
  const associes = d.tableau.filter((t) => t.uid);
  const groupes = programmesOrdonnes(associes).map((p) => [p, associes.filter((t) => t.programme === p)]);
  if (evol.comparer !== "indicateurs") {
    const un = indicateurUnites(d);
    return `<label class="fg-champ">Indicateur <select data-evol-un aria-label="Indicateur comparé">${groupes.map(([p, items]) => `<optgroup label="${echapper(p)}">${items.map((t) => `<option value="${t.uid}" ${t.uid === un?.uid ? "selected" : ""}>${echapper(t.nom)}</option>`).join("")}</optgroup>`).join("")}</select></label>`;
  }
  const choisis = uidsEvolution(d);
  return `<details class="fa-evol-choix"><summary>Indicateurs comparés (${choisis.length})</summary><div class="fa-evol-liste">
    <input type="search" class="fa-evol-filtre" placeholder="Filtrer les indicateurs…" aria-label="Filtrer les indicateurs">
    <div class="fa-evol-liste-actions"><span>Jusqu’à ${MAX_EVOLUTION} indicateurs peuvent être comparés.</span><button type="button" data-evol-selection="premiers">Sélectionner les ${MAX_EVOLUTION} premiers</button><button type="button" data-evol-selection="effacer">Effacer la sélection</button></div>
    ${groupes.map(([p, items]) => `<fieldset><legend>${echapper(p)}</legend>${items.map((t) => `<label data-nom="${echapper(sansAccents(t.nom))}"><input type="checkbox" data-evol-ind="${t.uid}" ${choisis.includes(t.uid) ? "checked" : ""}> ${echapper(t.nom)}</label>`).join("")}</fieldset>`).join("")}
  </div></details>`;
}
const sansAccents = (t) => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const segment = (attribut, valeur, options, etiquette) => `<span class="segmented" role="group" aria-label="${etiquette}">${options.map(([k, v]) => `<button type="button" ${attribut}="${k}" aria-pressed="${valeur === k}">${v}</button>`).join("")}</span>`;
function barreEvolution(d) {
  const comparer = d.etat.niveau === "district" ? [["indicateurs", "Indicateurs"], ["district", "Districts"]] : [["indicateurs", "Indicateurs"], ["region", "Régions"], ["district", "Districts"]];
  if (!comparer.some(([k]) => k === evol.comparer)) evol.comparer = "indicateurs";
  return `<div class="fa-evol-ctrl"><span class="fa-evol-lib">Comparer</span>${segment("data-evol-comparer", evol.comparer, comparer, "Comparer")}</div>
    <div class="fa-evol-ctrl" id="fa-evol-choix-ind">${choixIndicateursEvolution(d)}</div>
    <div class="fa-evol-ctrl"><span class="fa-evol-lib">Pas de temps</span>${segment("data-evol-pas", evol.pas, [["mois", "Mois"], ["trimestre", "Trimestre"], ["annee", "Année"]], "Pas de temps")}</div>
    <div class="fa-evol-ctrl"><span class="fa-evol-lib">Graphique</span>${segment("data-evol-type", evol.type, [["ligne", "〰 Courbes"], ["barres", "▮ Histogramme"]], "Type de graphique")}</div>
    <label class="fa-evol-ctrl"><span class="fa-evol-lib">Palette de couleurs</span><select data-evol-palette aria-label="Palette de couleurs">${PALETTES_SERIES.map((p) => `<option value="${p.id}" ${p.id === evol.palette ? "selected" : ""}>${p.nom}</option>`).join("")}</select></label>`;
}
// Périodes selon le pas : les mois de la sélection, ou les trimestres / années qui les couvrent (valeurs recalculées
// par DHIS2 sur chaque trimestre ou année entière, jamais additionnées ici).
function periodesDuPas(d) {
  if (evol.pas === "annee") return [...new Set(d.periodes.map((p) => p.slice(0, 4)))].sort();
  if (evol.pas === "trimestre") { const t = trimestresCouvrant(d.periodes); return t.length ? t : d.periodes; }
  return d.periodes;
}
const cacheEvolution = new Map();
function lireEvolution(params, cle) {
  if (!cacheEvolution.has(cle)) cacheEvolution.set(cle, lireDhis2("analytics.json", params).then((r) => r.donnees).catch((e) => { cacheEvolution.delete(cle); throw e; }));
  return cacheEvolution.get(cle);
}
function tracerEvolution(id, labels, series, { cible = null, libelle = "", horizontal = false } = {}) {
  if (evol.type === "barres") grapheBarresGroupees(id, labels, series, { horizontal, cible, libelleCible: libelle, palette: evol.palette });
  else grapheLigne(id, labels, series, { percent: false, pointOnlyTooltip: series.length > 1, cible, libelleCible: libelle, palette: evol.palette });
}
function tableauValeurs(titreLigne, labels, series) {
  return `<details><summary>Voir les valeurs</summary><div class="table-scroll"><table class="fa-table-chaude"><thead><tr><th>${echapper(titreLigne)}</th>${labels.map((l) => `<th>${echapper(l)}</th>`).join("")}</tr></thead>
    <tbody>${series.map((s) => `<tr><th scope="row">${echapper(s.label)}</th>${s.data.map((v) => (v === null || v === undefined ? `<td class="live-nd">—</td>` : `<td>${nombre(v)}</td>`)).join("")}</tr>`).join("")}</tbody></table></div></details>`;
}
const libelleCibleDe = (t) => (t?.cible === null || t?.cible === undefined ? "" : `Cible ${libelleCible(t)}`);
const texteType = () => (evol.type === "barres" ? "chaque barre" : "chaque courbe");
const notePas = () => (evol.pas === "annee" ? " Par année : valeur DHIS2 sur l’année entière, même si seuls certains mois sont cochés." : evol.pas === "trimestre" ? " Par trimestre : valeur DHIS2 sur chaque trimestre entier." : "");
function explicationSeuil(indicateur, series = []) {
  if (indicateur.cible === null || indicateur.cible === undefined) return "Aucun seuil n’est défini pour cet indicateur : le graphique compare les réalisations entre périodes.";
  const cible = Number(indicateur.cible);
  const limiteBasse = indicateur.sens === "bas";
  const regle = limiteBasse
    ? "Cible maximale : la réalisation doit rester à " + nombre(cible) + " ou moins (" + echapper(libelleCible(indicateur)) + ")."
    : "Cible minimale : la réalisation doit atteindre au moins " + nombre(cible) + " (" + echapper(libelleCible(indicateur)) + ").";
  const comptages = series.map((serie) => {
    const valeurs = serie.data.filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);
    if (!valeurs.length) return `${echapper(serie.label)} : aucune valeur disponible`;
    const conformes = valeurs.filter((v) => statutCible(v, cible, indicateur.sens) === "conforme").length;
    const depasses = valeurs.filter((v) => v > cible).length;
    return limiteBasse
      ? `${echapper(serie.label)} : ${conformes}/${valeurs.length} périodes respectent la limite, ${depasses} la dépassent`
      : `${echapper(serie.label)} : ${conformes}/${valeurs.length} périodes atteignent la cible, ${depasses} sont au-dessus`;
  }).join(" ; ");
  const exemple = series.flatMap((s) => s.data).filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number).find((v) => v > cible);
  const interpretation = exemple === undefined ? "" : limiteBasse
    ? " Une réalisation de " + nombre(exemple) + " dépasse la limite maximale de " + nombre(cible) + " de " + nombre(exemple - cible) + " : la cible n’est pas atteinte."
    : " Une réalisation de " + nombre(exemple) + " dépasse le minimum requis de " + nombre(cible) + " de " + nombre(exemple - cible) + " : la cible est atteinte.";
  return `<b>Comprendre le seuil :</b> ${regle}${interpretation}${comptages ? ` ${comptages}.` : ""}`;
}
const boutonCopierGraphique = (id) => `<button type="button" class="fa-copier-graphe" data-copier-graphe="${id}" title="Copier le graphique en image">Copier le graphique</button>`;
function ajouterActionsGraphiques(zone, infos = []) {
  zone.querySelectorAll("canvas").forEach((canvas, index) => {
    const info = infos[index] || infos[0];
    ajouterActionCanvas(canvas, info);
  });
}
function ajouterActionCanvas(canvas, info = {}) {
  const boite = canvas?.closest(".chartbox");
  if (!boite) return;
  let precedent = boite.previousElementSibling;
  while (precedent?.matches(".fa-copier-graphe, .fa-seuil-lecture")) {
    const aRetirer = precedent;
    precedent = precedent.previousElementSibling;
    aRetirer.remove();
  }
  const annotation = info.indicateur ? `<p class="note fa-seuil-lecture">${explicationSeuil(info.indicateur, info.series || [])}</p>` : "";
  boite.insertAdjacentHTML("beforebegin", `${boutonCopierGraphique(canvas.id)}${annotation}`);
}

async function copierGraphique(id, bouton) {
  const canvas = document.getElementById(id);
  if (!canvas) return;
  let typeCopie = "image";
  try {
    if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
      const image = await new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Image indisponible")), "image/png"));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
    } else throw new Error("Copie d’image indisponible");
  } catch {
    typeCopie = "valeurs";
    const tableau = canvas.closest(".fa-evol-fig")?.querySelector("table") || canvas.closest(".card")?.querySelector("table");
    const graphique = typeof Chart !== "undefined" ? Chart.getChart(canvas) : null;
    const texteGraphique = graphique ? [
      ["Série", ...graphique.data.labels].join("\t"),
      ...graphique.data.datasets.map((serie) => [serie.label || "Réalisation", ...serie.data.map((v) => v ?? "—")].join("\t")),
    ].join("\n") : "";
    const texte = texteGraphique || tableau?.innerText?.trim() || canvas.getAttribute("aria-label") || "Graphique FARS";
    if (!navigator.clipboard?.writeText) { alert("La copie n’est pas autorisée par ce navigateur. Ouvrez la page en HTTPS pour copier le graphique."); return; }
    try { await navigator.clipboard.writeText(texte); }
    catch { alert("Le navigateur a refusé la copie. Vérifiez les autorisations du presse-papiers."); return; }
  }
  const ancien = bouton.textContent;
  bouton.textContent = typeCopie === "image" ? "Image copiée !" : "Valeurs copiées !";
  window.setTimeout(() => { if (bouton.isConnected) bouton.textContent = ancien; }, 1800);
}

let jetonEvolution = 0;
async function dessinerEvolutions(d) {
  const zone = document.getElementById("fa-evol-corps");
  if (!zone) return;
  const jeton = ++jetonEvolution;
  const periodes = periodesDuPas(d);
  const annees = [...new Set(periodes.map((p) => p.slice(0, 4)))].sort();
  const ou = ouDeLaSelection(d.etat, d.meta);
  try {
    if (evol.comparer === "indicateurs") {
      const inds = uidsEvolution(d).map((u) => d.tableau.find((t) => t.uid === u)).filter(Boolean);
      if (!inds.length) { zone.innerHTML = `<p class="note">Cochez au moins un indicateur.</p>`; return; }
      let valeur;
      if (evol.pas === "mois") { const m = new Map(inds.flatMap((t) => d.periodes.map((p, k) => [`${t.uid}|${p}`, t.serie[k]]))); valeur = (u, p) => m.get(`${u}|${p}`) ?? null; }
      else {
        zone.innerHTML = chargementHtml();
        const uids = inds.map((t) => t.uid);
        const donnees = await lireEvolution({ dimension: [`dx:${uids.join(";")}`, `pe:${periodes.join(";")}`], filter: ou, skipMeta: "true" }, `ind|${uids}|${periodes}|${ou}`);
        const m = new Map(lignesAnalytics(donnees).map((l) => [`${l.dx}|${l.pe}`, arrondi1(l.valeur)]));
        valeur = (u, p) => m.get(`${u}|${p}`) ?? null;
      }
      if (jeton !== jetonEvolution || !zone.isConnected) return;
      if (evol.pas !== "annee" && annees.length > 1) {
        // Plusieurs années : un graphique par indicateur, une couleur par année, sur les mêmes mois / trimestres.
        const sous = [...new Set(periodes.map((p) => p.slice(4)))].sort();
        const labels = sous.map((x) => sansAnnee(`${annees[0]}${x}`));
        const graphes = inds.map((t) => ({ t, series: annees.map((a) => ({ label: a, data: sous.map((x) => (periodes.includes(`${a}${x}`) ? valeur(t.uid, `${a}${x}`) : null)) })) }));
        zone.innerHTML = `<p class="note fa-comp-lecture"><b>Comment lire :</b> un graphique par indicateur ; ${texteType()} de couleur est une année (${annees.join(", ")}), sur les mêmes ${evol.pas === "mois" ? "mois" : "trimestres"}. On compare ainsi directement ${evol.pas === "mois" ? "un mois" : "un trimestre"} d’une année à l’autre. Ligne en pointillés : cible.${notePas()}</p>
          <div class="fa-evol-annees">${graphes.map(({ t }, i) => `<figure class="fa-evol-fig"><figcaption><b>${echapper(t.nom)}</b><small>${echapper(t.programme)} · ${t.cible === null || t.cible === undefined ? "sans cible" : `cible ${echapper(libelleCible(t))}`}</small></figcaption><div class="chartbox"><canvas id="fa-evol-${i}" role="img" aria-label="${echapper(t.nom)} : comparaison des années ${annees.join(", ")}"></canvas></div>${tableauValeurs("Année", labels, graphes[i].series)}</figure>`).join("")}</div>`;
        ajouterActionsGraphiques(zone, graphes.map(({ t, series }) => ({ indicateur: t, series })));
        graphes.forEach(({ t, series }, i) => tracerEvolution(`fa-evol-${i}`, labels, series, { cible: t.cible ?? null, libelle: libelleCibleDe(t) }));
        return;
      }
      const labels = periodes.map(libellePeriode);
      const series = inds.map((t) => ({ label: t.nom, data: periodes.map((p) => valeur(t.uid, p)) }));
      const echelles = inds.length > 1 && new Set(series.map((s) => (Math.max(0, ...s.data.filter((x) => x !== null)) > 150 ? "grand" : "petit"))).size > 1;
      const un = inds.length === 1 ? inds[0] : null;
      zone.innerHTML = `<p class="note fa-comp-lecture"><b>Comment lire :</b> ${inds.length > 1 ? `${inds.length} indicateurs comparés, ${texteType()} de couleur est un indicateur (voir la légende).${echelles ? " <b>Attention :</b> échelles différentes (nombres et taux) : comparez surtout les tendances." : ""}` : `évolution de « ${echapper(un.nom)} »${un.cible !== null && un.cible !== undefined ? ` ; ligne en pointillés : cible (${echapper(libelleCible(un))})` : ""}.`}${notePas()} Cliquez sur un nom de la légende pour masquer ou afficher une série.</p>
        <div class="chartbox fa-evol-grande"><canvas id="fa-evol-0" role="img" aria-label="Évolution comparée des indicateurs"></canvas></div>${tableauValeurs("Indicateur", labels, series)}`;
      ajouterActionsGraphiques(zone, un ? [{ indicateur: un, series }] : []);
      tracerEvolution("fa-evol-0", labels, series, { cible: un?.cible ?? null, libelle: libelleCibleDe(un) });
      return;
    }
    // Régions ou districts : un indicateur, une série par unité (courbes) ou par période (histogramme).
    const t = indicateurUnites(d);
    if (!t) return;
    zone.innerHTML = chargementHtml();
    const ouUnites = ouPourNiveau(d, evol.comparer);
    const donnees = await lireEvolution({ dimension: [`dx:${t.uid}`, ouUnites, `pe:${periodes.join(";")}`] }, `ou|${t.uid}|${periodes}|${ouUnites}`);
    if (jeton !== jetonEvolution || !zone.isConnected) return;
    const lignes = lignesAnalytics(donnees);
    const m = new Map(lignes.map((l) => [`${l.ou}|${l.pe}`, arrondi1(l.valeur)]));
    const derniere = (u) => { for (let k = periodes.length - 1; k >= 0; k--) { const v = m.get(`${u}|${periodes[k]}`); if (v !== undefined && v !== null) return v; } return -Infinity; };
    const unites = [...new Set(lignes.map((l) => l.ou))].map((u) => ({ u, nom: nomUnite(donnees, u) })).sort((a, b) => derniere(b.u) - derniere(a.u));
    const [nomSingulier, nomPluriel] = NOMS_COMPARAISON[evol.comparer];
    if (!unites.length) { zone.innerHTML = `<p class="live-nd">${NON_DISPONIBLE}</p>`; return; }
    const cible = { cible: t.cible ?? null, libelle: libelleCibleDe(t) };
    if (evol.type === "barres") {
      const labels = unites.map((x) => x.nom);
      const series = periodes.map((p) => ({ label: libellePeriode(p), data: unites.map((x) => m.get(`${x.u}|${p}`) ?? null) }));
      const horizontal = unites.length > 12;
      const conseil = periodes.length > 8 ? ` <b>${periodes.length} périodes :</b> pour un histogramme plus lisible, choisissez le pas « Trimestre » ou « Année ».` : "";
      zone.innerHTML = `<p class="note fa-comp-lecture"><b>Comment lire :</b> « ${echapper(t.nom)} » par ${nomSingulier} ; pour chaque ${nomSingulier}, une barre par période (couleur = période, voir la légende), pour comparer par exemple ${annees.length > 1 ? `${annees.join(" et ")}` : "les mois entre eux"}. ${majuscule(nomPluriel)} classé${nomSingulier === "région" ? "e" : ""}s selon leur dernière valeur.${cible.cible !== null ? ` Ligne en pointillés : cible (${echapper(libelleCible(t))}).` : ""}${notePas()}${conseil}</p>
        <div class="chartbox" style="height:${horizontal ? Math.max(320, unites.length * (8 * periodes.length + 10) + 90) : 380}px"><canvas id="fa-evol-0" role="img" aria-label="${echapper(t.nom)} par ${nomSingulier} et par période"></canvas></div>
        ${tableauValeurs(majuscule(nomSingulier), periodes.map(libellePeriode), unites.map((x) => ({ label: x.nom, data: periodes.map((p) => m.get(`${x.u}|${p}`) ?? null) })))}`;
      ajouterActionsGraphiques(zone, [{ indicateur: t, series }]);
      tracerEvolution("fa-evol-0", labels, series, { ...cible, horizontal });
      return;
    }
    const labels = periodes.map(libellePeriode);
    const series = unites.map((x) => ({ label: x.nom, data: periodes.map((p) => m.get(`${x.u}|${p}`) ?? null) }));
    zone.innerHTML = `<p class="note fa-comp-lecture"><b>Comment lire :</b> évolution de « ${echapper(t.nom)} », une courbe par ${nomSingulier} (${unites.length} ${nomPluriel}), classé${nomSingulier === "région" ? "e" : ""}s dans la légende de la plus haute à la plus basse dernière valeur. Cliquez sur un nom pour masquer ou afficher sa courbe.${cible.cible !== null ? ` Ligne en pointillés : cible (${echapper(libelleCible(t))}).` : ""}${notePas()}</p>
      <div class="chartbox fa-evol-grande"><canvas id="fa-evol-0" role="img" aria-label="${echapper(t.nom)} : une courbe par ${nomSingulier}"></canvas></div>${tableauValeurs(majuscule(nomSingulier), labels, series)}`;
    ajouterActionsGraphiques(zone, [{ indicateur: t, series }]);
    tracerEvolution("fa-evol-0", labels, series, cible);
  } catch (erreur) { if (zone.isConnected) zone.innerHTML = erreurHtml(erreur); }
}
// Sans indicateur coché, la comparaison suit l'indicateur analysé.
function suivreFocusEvolution() {
  if (!dernier) return;
  if (evol.comparer === "indicateurs" && indicateursEvolution.length) return;
  if (evol.comparer !== "indicateurs" && evol.indicateur) return;
  const zone = document.getElementById("fa-evol-choix-ind");
  if (zone) zone.innerHTML = choixIndicateursEvolution(dernier);
  dessinerEvolutions(dernier);
}
function rafraichirBarreEvolution() {
  const barre = document.querySelector("#fa-evolutions .fa-evol-barre");
  if (barre && dernier) barre.innerHTML = barreEvolution(dernier);
  if (dernier) dessinerEvolutions(dernier);
}

// Analyse détaillée : courbe de l'indicateur sur toute la sélection, ou une courbe par région / district.
async function dessinerEvolution(d, ma = generation) {
  const ind = indicateurFocus(d);
  const lecture = document.getElementById("fa-evolution-lecture");
  if (!ind) return;
  const labels = d.periodes.map(libellePeriode);
  const optionsCible = { percent: false, cible: ind.cible ?? null, libelleCible: ind.cible === null || ind.cible === undefined ? "" : `Cible ${libelleCible(ind)}` };
  if (evolutionPar === "ensemble") {
    const v = ind.serie.filter((x) => x !== null);
    if (lecture) lecture.innerHTML = v.length ? `<b>Comment lire :</b> réalisation de « ${echapper(ind.nom)} » mois par mois sur toute la sélection${ind.cible !== null && ind.cible !== undefined ? ` ; la ligne en pointillés marque la cible (${echapper(libelleCible(ind))})` : ""}. Première valeur : ${nombre(v[0])}, dernière : ${nombre(v.at(-1))}, plus haute : ${nombre(Math.max(...v))}, plus basse : ${nombre(Math.min(...v))}.` : `Aucune valeur sur la période pour « ${echapper(ind.nom)} ».`;
    ajouterActionCanvas(document.getElementById("fa-evolution"), { indicateur: ind, series: [{ label: ind.nom, data: ind.serie }] });
    grapheLigne("fa-evolution", labels, [{ label: ind.nom, data: ind.serie }], { ...optionsCible, filled: true, palette: evol.palette });
    return;
  }
  const ou = ouComparaison(d);
  const [, nomPluriel] = NOMS_COMPARAISON[niveauComparaison(d)];
  if (lecture) lecture.textContent = "Chargement des courbes par unité…";
  try {
    const r = await lireDhis2("analytics.json", { dimension: [`dx:${ind.uid}`, ou, `pe:${d.periodes.join(";")}`] });
    if (ma !== generation || !document.getElementById("fa-evolution")) return;
    const valeurs = new Map(lignesAnalytics(r.donnees).map((l) => [`${l.ou}|${l.pe}`, Math.round(l.valeur * 10) / 10]));
    const unites = [...new Set(lignesAnalytics(r.donnees).map((l) => l.ou))].map((u) => ({ u, nom: nomUnite(r.donnees, u), serie: d.periodes.map((p) => valeurs.get(`${u}|${p}`) ?? null) }));
    const derniere = (s) => [...s].reverse().find((x) => x !== null) ?? -Infinity;
    unites.sort((a, b) => derniere(b.serie) - derniere(a.serie));
    if (lecture) lecture.innerHTML = unites.length ? `<b>Comment lire :</b> une courbe par ${nomPluriel === "régions" ? "région" : "district"} (${unites.length} ${nomPluriel}), classées dans la légende de la plus haute à la plus basse dernière valeur. Cliquez sur un nom dans la légende pour masquer ou afficher sa courbe.${ind.cible !== null && ind.cible !== undefined ? ` Ligne en pointillés : cible (${echapper(libelleCible(ind))}).` : ""}` : `Aucune valeur par ${nomPluriel === "régions" ? "région" : "district"} sur la période.`;
    const series = unites.map((x) => ({ label: x.nom, data: x.serie }));
    ajouterActionCanvas(document.getElementById("fa-evolution"), { indicateur: ind, series });
    grapheLigne("fa-evolution", labels, series, { ...optionsCible, pointOnlyTooltip: true, palette: evol.palette });
  } catch (erreur) { if (lecture) lecture.innerHTML = erreurHtml(erreur); }
}

// ---------------------------------------------------------------- comparaison géographique
// Régions ou districts, sur toute la période (une barre par unité, triées, ligne de cible) ou mois par mois
// (barres groupées si c'est lisible, sinon tableau coloré unités × mois). Une phrase explique la lecture.
const NOMS_COMPARAISON = { region: ["région", "régions"], district: ["district", "districts"] };
function niveauComparaison(d) {
  if (d.etat.niveau === "district") return "district";
  return comparerPar || "region";
}
function outilsComparaison(d) {
  const par = niveauComparaison(d);
  const choix = d.etat.niveau === "district" ? [["district", "Districts"]] : [["region", "Régions"], ["district", "Districts"]];
  return `<div class="fa-comp-outils">
    <label class="fg-champ">Comparer <select data-fa="comparer-par">${choix.map(([k, v]) => `<option value="${k}" ${k === par ? "selected" : ""}>${v}</option>`).join("")}</select></label>
    <span class="segmented" role="group" aria-label="Présentation de la comparaison">${[["total", "Toute la période"], ["mois", "Mois par mois"]].map(([k, v]) => `<button type="button" data-comp="${k}" aria-pressed="${presentation === k}">${v}</button>`).join("")}</span></div>`;
}
function ouComparaison(d) { return ouPourNiveau(d, niveauComparaison(d)); }
function ouPourNiveau(d, niveau) {
  const { etat } = d;
  const racine = d.meta.racine.id;
  if (niveau === "district") {
    if (etat.niveau === "district" && etat.unites.length) return `ou:${etat.unites.join(";")}`;
    if (etat.niveau === "region" && etat.unites.length) return `ou:${etat.unites.join(";")};LEVEL-${NIVEAUX.district.niveau}`;
    return `ou:${racine};LEVEL-${NIVEAUX.district.niveau}`;
  }
  if (etat.niveau === "region" && etat.unites.length) return `ou:${etat.unites.join(";")}`;
  return `ou:${racine};LEVEL-${NIVEAUX.region.niveau}`;
}
const nomUnite = (donnees, id) => (donnees?.metaData?.items?.[id]?.name || id).replace(/^DRS[_ ]/, "");
const arrondi1 = (v) => (v === null || v === undefined || Number.isNaN(v) ? null : Math.round(v * 10) / 10);
const majuscule = (t) => `${t[0].toUpperCase()}${t.slice(1)}`;
const LEGENDE_STATUTS = `<span class="fa-leg"><i class="conforme"></i>Cible atteinte</span><span class="fa-leg"><i class="surveiller"></i>Proche (au moins 80 % de la cible)</span><span class="fa-leg"><i class="critique"></i>Loin de la cible</span>`;

function lectureComparaison(ind, lignes, [nomSingulier, nomPluriel], periodeTexte) {
  const avec = lignes.filter((l) => l.valeur !== null);
  if (!avec.length) return "";
  const meilleur = avec[0];
  const faible = avec.at(-1);
  const aCible = ind.cible !== null && ind.cible !== undefined;
  const atteinte = aCible ? ` <b>${avec.filter((l) => statutCible(l.valeur, ind.cible, ind.sens) === "conforme").length} ${nomPluriel} sur ${avec.length}</b> atteignent la cible (${echapper(libelleCible(ind))}, ligne en pointillés).` : " Aucune cible n’est fixée pour cet indicateur.";
  return `<p class="note fa-comp-lecture"><b>Comment lire :</b> chaque barre est la réalisation de « ${echapper(ind.nom)} » dans un${nomSingulier === "région" ? "e" : ""} ${nomSingulier}, calculée par DHIS2 (numérateur ÷ dénominateur) sur ${echapper(periodeTexte)}, de la plus forte à la plus faible. La couleur indique la position par rapport à la cible.${atteinte} Plus haute : <b>${echapper(meilleur.nom)}</b> (${nombre(meilleur.valeur)}) ; plus basse : <b>${echapper(faible.nom)}</b> (${nombre(faible.valeur)}), soit un écart de ${nombre(meilleur.valeur - faible.valeur)}.</p>`;
}

async function dessinerComparaison(d, ma) {
  const zone = document.getElementById("fa-comparaison");
  const ind = indicateurFocus(d);
  if (!zone || !ind) return;
  const ou = ouComparaison(d);
  const noms = NOMS_COMPARAISON[niveauComparaison(d)];
  const [nomSingulier] = noms;
  const periodeTexte = `${libellePeriode(d.periodes[0])}${d.periodes.length > 1 ? ` à ${libellePeriode(d.periodes.at(-1))}` : ""}`;
  const aCible = ind.cible !== null && ind.cible !== undefined;
  const optionsCible = { cible: aCible ? ind.cible : null, libelleCible: `Cible ${libelleCible(ind)}` };
  const couleur = (v) => { const s = statutCible(v, ind.cible, ind.sens); return getComputedStyle(document.documentElement).getPropertyValue(`--${s === "inconnu" ? "primary" : s}`).trim() || "#087f5b"; };
  zone.innerHTML = chargementHtml();
  try {
    const total = await lireDhis2("analytics.json", { dimension: [`dx:${ind.uid}`, ou], filter: `pe:${d.periodes.join(";")}`, includeNumDen: "true" });
    if (ma !== generation || !zone.isConnected) return;
    const lignes = lignesAnalytics(total.donnees).map((l) => ({ ...l, valeur: arrondi1(l.valeur), nom: nomUnite(total.donnees, l.ou) })).sort((a, b) => b.valeur - a.valeur);
    if (!lignes.length) { zone.innerHTML = `<p class="live-nd">${NON_DISPONIBLE}</p>`; return; }
    const legende = aCible ? `<p class="fa-legende">${LEGENDE_STATUTS}<span class="fa-leg"><i class="cible"></i>Cible ${echapper(libelleCible(ind))}</span></p>` : "";
    if (presentation === "total") {
      const tableau = `<div class="table-scroll"><table><thead><tr><th>${majuscule(nomSingulier)}</th><th>Réalisation</th><th>Numérateur</th><th>Dénominateur</th><th>Statut</th></tr></thead><tbody>${lignes.map((l) => { const s = statutCible(l.valeur, ind.cible, ind.sens); return `<tr><th scope="row">${echapper(l.nom)}</th>${valeurCellule(l.valeur)}${valeurCellule(Number(l.numerator), 0)}${valeurCellule(Number(l.denominator), 0)}<td><span class="status-chip ${s}">${LIBELLE_STATUT[s]}</span></td></tr>`; }).join("")}</tbody></table></div>`;
      zone.innerHTML = `${lectureComparaison(ind, lignes, noms, periodeTexte)}${legende}
        <div class="chartbox" style="height:${Math.max(220, lignes.length * 26 + 70)}px"><canvas id="fa-barres" role="img" aria-label="Réalisation de ${echapper(ind.nom)} par ${nomSingulier}, ${echapper(periodeTexte)}"></canvas></div>
        <details><summary>Voir le tableau</summary>${tableau}</details>`;
      ajouterActionsGraphiques(zone, [{ indicateur: ind, series: [{ label: noms[1], data: lignes.map((l) => l.valeur) }] }]);
      grapheBarres("fa-barres", lignes.map((l) => l.nom), lignes.map((l) => l.valeur), { horizontal: true, pourcent: false, etiquettes: true, couleurParValeur: couleur, nomValeur: "Réalisation", ...optionsCible });
      return;
    }
    // Mois par mois : une valeur par unité et par période.
    const r = await lireDhis2("analytics.json", { dimension: [`dx:${ind.uid}`, ou, `pe:${d.periodes.join(";")}`], skipMeta: "true" });
    if (ma !== generation || !zone.isConnected) return;
    const valeurs = new Map(lignesAnalytics(r.donnees).map((l) => [`${l.ou}|${l.pe}`, arrondi1(l.valeur)]));
    const v = (u, pe) => valeurs.get(`${u}|${pe}`) ?? null;
    const lisible = d.periodes.length <= 6 && lignes.length * d.periodes.length <= 150;
    const cellule = (x) => { if (x === null) return `<td class="fa-chaud nd">—</td>`; const s = statutCible(x, ind.cible, ind.sens); return `<td class="fa-chaud ${s}">${nombre(x)}</td>`; };
    const tableauMois = `<div class="table-scroll"><table class="fa-table-chaude"><thead><tr><th>${majuscule(nomSingulier)}</th>${d.periodes.map((pe) => `<th>${echapper(libellePeriode(pe))}</th>`).join("")}<th>Toute la période</th></tr></thead>
      <tbody>${lignes.map((l) => `<tr><th scope="row">${echapper(l.nom)}</th>${d.periodes.map((pe) => cellule(v(l.ou, pe))).join("")}${cellule(l.valeur)}</tr>`).join("")}</tbody></table></div>`;
    const lecture = `<p class="note fa-comp-lecture"><b>Comment lire :</b> réalisation de « ${echapper(ind.nom)} » pour chaque ${nomSingulier} et chaque mois${aCible ? `, comparée à la cible ${echapper(libelleCible(ind))}` : ""}. ${lisible ? `Chaque couleur de barre est un mois (voir la légende)${aCible ? " ; la ligne en pointillés marque la cible" : ""}.` : `Avec ${d.periodes.length} mois, un graphique serait illisible : le tableau colore chaque case selon la cible (vert : atteinte, jaune : proche, rouge : loin, gris : sans donnée).`} Les ${noms[1]} sont classés selon leur réalisation sur toute la période.</p>`;
    if (lisible) {
      zone.innerHTML = `${lecture}<div class="chartbox" style="height:${Math.max(260, lignes.length * (14 * d.periodes.length + 12) + 90)}px"><canvas id="fa-barres" role="img" aria-label="Réalisation de ${echapper(ind.nom)} par ${nomSingulier} et par mois"></canvas></div>
        <details><summary>Voir le tableau mois par mois</summary>${legende}${tableauMois}</details>`;
      const series = d.periodes.map((pe) => ({ label: libellePeriode(pe), data: lignes.map((l) => v(l.ou, pe)) }));
      ajouterActionsGraphiques(zone, [{ indicateur: ind, series }]);
      grapheBarresGroupees("fa-barres", lignes.map((l) => l.nom), series, { horizontal: true, palette: evol.palette, ...optionsCible });
    } else {
      zone.innerHTML = `${lecture}${legende}${tableauMois}`;
    }
  } catch (erreur) { if (zone.isConnected) zone.innerHTML = erreurHtml(erreur); }
}

async function dessinerDesagregation(d, ma) {
  const zone = document.getElementById("fa-desagregation");
  const ind = indicateurFocus(d);
  if (!zone || !ind) return;
  const dispo = d.categories.get(ind.uid) || [];
  if (!dispo.length) { zone.innerHTML = `<p class="note">Cet indicateur n’a pas de désagrégation dans DHIS2 (catégorie « default » seulement).</p>`; return; }
  // Caractéristique choisie dans les filtres si elle existe pour cet indicateur, sinon la première disponible.
  const choisie = dispo.find((c) => d.etat.desagregations[c.id]?.length) || dispo[0];
  const options = d.etat.desagregations[choisie.id]?.length ? d.etat.desagregations[choisie.id] : choisie.options.map((o) => o.id);
  try {
    const r = await lireDhis2("analytics.json", { dimension: [`dx:${ind.uid}`, `${choisie.id}:${options.join(";")}`], filter: [`pe:${d.periodes.join(";")}`, ouDeLaSelection(d.etat, d.meta)] });
    if (ma !== generation || !zone.isConnected) return;
    const lignes = lignesAnalytics(r.donnees);
    const valeurs = options.map((o) => { const l = lignes.find((x) => x[choisie.id] === o); return { nom: choisie.options.find((x) => x.id === o)?.nom || o, valeur: l ? Math.round(l.valeur * 10) / 10 : null }; });
    zone.innerHTML = `<p class="note">${echapper(choisie.nom)} · ${echapper(ind.nom)}${dispo.length > 1 ? ` (autres caractéristiques disponibles dans les filtres : ${dispo.filter((c) => c !== choisie).map((c) => echapper(c.nom)).join(", ")})` : ""}</p>
      <div class="chartbox" style="height:${Math.max(200, valeurs.length * 28 + 60)}px"><canvas id="fa-desag" role="img" aria-label="Désagrégation par ${echapper(choisie.nom)}"></canvas></div>
      <ul class="ql-compteurs">${valeurs.map((v) => `<li><span>${echapper(v.nom)}</span>${v.valeur === null ? `<span class="live-nd">${NON_DISPONIBLE}</span>` : `<b>${nombre(v.valeur)}</b>`}</li>`).join("")}</ul>`;
    ajouterActionsGraphiques(zone);
    grapheBarres("fa-desag", valeurs.map((v) => v.nom), valeurs.map((v) => v.valeur), { horizontal: true, pourcent: false, etiquettes: true });
  } catch (erreur) { if (zone.isConnected) zone.innerHTML = erreurHtml(erreur); }
}

function lignesExport(d) {
  const v = (x) => (x === null || x === undefined ? NON_DISPONIBLE : x);
  return d.tableau.map((t) => [t.programme, t.nom, t.cible === null || t.cible === undefined ? "" : `${t.sens === "bas" ? "≤ " : "≥ "}${t.cible}`, t.uid ? v(t.valeur) : "à associer", v(t.ecart), v(t.numerateur), v(t.denominateur), libelleStatut(t)]);
}

function surChangement(e, racine) {
  if (e.target.dataset?.evolPalette !== undefined && dernier) {
    e.stopPropagation();
    evol.palette = e.target.value;
    try { localStorage.setItem("fars-palette-series", evol.palette); } catch { /* préférence de session uniquement */ }
    dessinerEvolutions(dernier);
    dessinerEvolution(dernier, generation);
    dessinerComparaison(dernier, generation);
    return;
  }
  if (e.target.dataset?.evolUn !== undefined && dernier) { e.stopPropagation(); evol.indicateur = e.target.value; dessinerEvolutions(dernier); return; }
  if (e.target.dataset?.evolInd && dernier) {
    e.stopPropagation();
    const cases = [...document.querySelectorAll("#fa-evolutions [data-evol-ind]")];
    let choisis = cases.filter((c) => c.checked).map((c) => c.dataset.evolInd);
    if (choisis.length > MAX_EVOLUTION) { e.target.checked = false; choisis = choisis.filter((u) => u !== e.target.dataset.evolInd); alert(`Au plus ${MAX_EVOLUTION} indicateurs à la fois, pour que le graphique reste lisible.`); }
    indicateursEvolution = choisis;
    const resume = document.querySelector("#fa-evolutions .fa-evol-choix summary");
    if (resume) resume.textContent = choisis.length ? `Indicateurs comparés (${choisis.length})` : "Indicateur analysé seul";
    dessinerEvolutions(dernier);
    return;
  }
  const champ = e.target.dataset?.fa;
  if (!champ) return;
  e.stopPropagation();
  if (champ === "programme") { programmeChoisi = e.target.value; focus = null; charger(racine); }
  else if (champ === "comparer-par" && dernier) { comparerPar = e.target.value; dessinerComparaison(dernier, generation); if (evolutionPar === "unites") dessinerEvolution(dernier, generation); }
  else if (champ === "focus" && dernier) {
    focus = e.target.value;
    document.querySelectorAll("#fa-tableau tr[data-focus]").forEach((tr) => tr.classList.toggle("fa-ligne-active", tr.dataset.focus === focus));
    const ma = generation; suivreFocusEvolution(); dessinerEvolution(dernier, ma); dessinerComparaison(dernier, ma); dessinerDesagregation(dernier, ma);
  }
}

function surClic(e, racine) {
  const b = e.target.closest("button");
  if (b?.dataset.evolSelection && dernier) {
    const cases = [...document.querySelectorAll("#fa-evolutions [data-evol-ind]")];
    if (b.dataset.evolSelection === "effacer") cases.forEach((c) => { c.checked = false; });
    else {
      cases.forEach((c) => { c.checked = false; });
      const visibles = [...document.querySelectorAll("#fa-evolutions .fa-evol-liste label[data-nom]:not([hidden]) input[data-evol-ind]")];
      visibles.slice(0, MAX_EVOLUTION).forEach((c) => { c.checked = true; });
    }
    indicateursEvolution = cases.filter((c) => c.checked).map((c) => c.dataset.evolInd);
    const resume = document.querySelector("#fa-evolutions .fa-evol-choix summary");
    if (resume) resume.textContent = indicateursEvolution.length ? `Indicateurs comparés (${indicateursEvolution.length})` : "Indicateur analysé seul";
    dessinerEvolutions(dernier);
    return;
  }
  if (b?.dataset.copierGraphe) { copierGraphique(b.dataset.copierGraphe, b); return; }
  if (b && dernier && (b.dataset.evolComparer || b.dataset.evolPas || b.dataset.evolType)) {
    if (b.dataset.evolComparer) evol.comparer = b.dataset.evolComparer;
    if (b.dataset.evolPas) evol.pas = b.dataset.evolPas;
    if (b.dataset.evolType) evol.type = b.dataset.evolType;
    rafraichirBarreEvolution();
    return;
  }
  if (b?.dataset.evolPar && dernier) {
    evolutionPar = b.dataset.evolPar;
    b.parentElement.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    dessinerEvolution(dernier, generation);
    return;
  }
  if (b?.dataset.comp && dernier) {
    presentation = b.dataset.comp;
    b.parentElement.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    dessinerComparaison(dernier, generation);
    return;
  }
  if (!b) {
    const ligne = e.target.closest("tr[data-focus]");
    if (ligne && !e.target.closest("a")) choisirFocus(ligne.dataset.focus);
    return;
  }
  const liste = indicateursSuivis();
  const programmes = programmesOrdonnes(liste);
  if (b.dataset.action === "actualiser") charger(racine, { actualiser: true });
  else if (b.dataset.action === "ajouter") {
    ouvrirAjoutIndicateur({ programmes, suivis: liste.map((i) => i.uid).filter(Boolean), modele: programmeChoisi === TOUS ? null : { nom: "", programme: programmeChoisi, cible: null, sens: "haut" } }, (nouvel) => {
      if (liste.some((i) => i.uid === nouvel.uid)) { alert("Cet indicateur est déjà suivi."); return; }
      enregistrerIndicateurs([...liste, { ...nouvel, id: nouvel.uid }]);
      charger(racine);
    });
  } else if (b.dataset.associer) {
    const modele = liste.find((i) => i.id === b.dataset.associer);
    if (!modele) return;
    ouvrirAjoutIndicateur({ programmes, suivis: liste.map((i) => i.uid).filter(Boolean), modele }, (choisi) => {
      enregistrerIndicateurs(liste.map((i) => (i.id === modele.id ? { ...i, ...choisi, id: choisi.uid } : i)));
      charger(racine);
    });
  } else if (b.dataset.retirer) {
    const cible = liste.find((i) => i.id === b.dataset.retirer);
    if (cible && confirm(`Retirer « ${cible.nom} » du suivi ? (vous pourrez le rajouter plus tard)`)) {
      enregistrerIndicateurs(liste.filter((i) => i.id !== cible.id));
      charger(racine);
    }
  } else if (b.dataset.action === "defaut") {
    if (confirm("Rétablir la liste d’indicateurs du canevas ? Vos ajouts et retraits seront effacés.")) { reinitialiserIndicateurs(); charger(racine); }
  } else if (b.dataset.export === "fars" && dernier) {
    const entetes = ["Programme", "Indicateur", "Cible", "Réalisation", "Écart", "Numérateur", "Dénominateur", "Statut"];
    const nom = `situation_indicateurs_fars_${new Date().toISOString().slice(0, 10)}`;
    if (b.dataset.format === "csv") exporterCsv(nom, entetes, lignesExport(dernier), resumeFiltres(dernier.etat));
    else exporterXlsx(nom, entetes, lignesExport(dernier), resumeFiltres(dernier.etat)).catch((erreur) => alert(erreur.message));
  }
}
