// Ajout (ou association) d'un indicateur FARS : recherche dans tous les indicateurs DHIS2 (par nom ou par groupe),
// choix du programme, de la cible et du sens. Le choix est gardé dans le navigateur (aucun code PIN, rien n'est
// écrit dans DHIS2).
import { lireDhis2 } from "./dhis2-client.js";
import { libellePeriode } from "./filtres-globaux.js";
import { miniCourbe } from "./live-ui.js";
import { echapper, erreurHtml, lignesAnalytics, NON_DISPONIBLE, nombre } from "./pages-live.js";

// Nettoie une liste saisie (UID valides, sans doublon, cible numérique « 80,5 » acceptée).
export function nettoyerIndicateurs(liste) {
  const indicateurs = [];
  const cibles = {};
  for (const i of liste) {
    if (!/^[A-Za-z0-9]{11}$/.test(i.uid) || indicateurs.some((x) => x.uid === i.uid)) continue;
    indicateurs.push({ uid: i.uid, nom: String(i.nom || "").trim().slice(0, 120) || i.uid, programme: String(i.programme || "").trim().slice(0, 60) || "Autres" });
    const cible = String(i.cible ?? "").replace(",", ".").trim();
    if (cible !== "" && Number.isFinite(Number(cible))) cibles[i.uid] = Number(cible);
  }
  return { indicateurs, cibles };
}

// options : { programmes: [..], modele: indicateur existant à associer (nom, programme, cible, sens) ou null,
//             suivis: [uid déjà suivis] }
// surValidation({ uid, nom, programme, cible, sens })
const PERIODES_APERCU = "LAST_12_MONTHS";
const sansAccents = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Indicateurs où « moins, c'est mieux » (simple suggestion, modifiable).
const MOTS_MAXIMUM = /deces|mortalit|letalit|abandon|rupture|perdu|echec|deperdition|complication/;

export async function ouvrirAjoutIndicateur({ programmes = [], modele = null, suivis = [] } = {}, surValidation) {
  document.getElementById("dlg-fars")?.remove();
  const dialogue = document.createElement("dialog");
  dialogue.id = "dlg-fars";
  dialogue.className = "live-dialogue dlg-moderne";
  dialogue.setAttribute("aria-labelledby", "dlg-fars-titre");
  const titre = modele ? `Associer « ${modele.nom} » à un indicateur DHIS2` : "Ajouter un indicateur FARS";
  dialogue.innerHTML = `<form method="dialog" class="live-dialogue-corps">
    <header class="dlg-tete"><div><p class="eyebrow">INDICATEURS FARS · DHIS2</p><h2 id="dlg-fars-titre">${echapper(titre)}</h2></div><button type="button" class="icon-button" data-fermer aria-label="Fermer">×</button></header>
    <ol class="dlg-etapes" aria-hidden="true"><li class="actif" data-etape="1">Choisir l’indicateur</li><li data-etape="2">Programme et cible</li></ol>
    <div class="dlg-f-grille">
      <section class="dlg-colonne">
        <div class="dlg-recherche"><span aria-hidden="true">⌕</span><input type="search" id="dlg-fars-recherche" placeholder="Rechercher : mots du nom ou code (ex. CPN 1, RR1, MILDA…)" value="${echapper(modele ? modele.nom.split(/[(,]/)[0].slice(0, 40) : "")}" aria-label="Rechercher un indicateur DHIS2" autocomplete="off"></div>
        <label class="fg-champ dlg-groupe">ou parcourir un groupe DHIS2 <select id="dlg-fars-groupe"><option value="">— Chargement… —</option></select></label>
        <p class="dlg-compte" id="dlg-fars-compte" aria-live="polite"></p>
        <div class="dlg-resultats" id="dlg-fars-resultats" role="radiogroup" aria-label="Indicateurs DHIS2"><p class="dlg-vide">Tapez au moins 2 lettres ou choisissez un groupe.</p></div>
      </section>
      <section class="dlg-colonne">
        <div class="dlg-apercu" id="dlg-fars-apercu"><p class="dlg-vide">Sélectionnez un indicateur pour voir ses 12 derniers mois dans DHIS2 (niveau national).</p></div>
        <label class="fg-champ">Nom affiché <input type="text" id="dlg-fars-nom" value="${echapper(modele?.nom || "")}" placeholder="repris de DHIS2 si vide"></label>
        <label class="fg-champ">Programme <input type="text" id="dlg-fars-programme" list="dlg-fars-programmes" value="${echapper(modele?.programme || "")}" placeholder="ex. PEV, Paludisme…"></label>
        <datalist id="dlg-fars-programmes">${programmes.map((p) => `<option value="${echapper(p)}">`).join("")}</datalist>
        <div class="dlg-puces" id="dlg-fars-puces-prog">${programmes.map((p) => `<button type="button" class="dlg-puce" data-programme="${echapper(p)}">${echapper(p)}</button>`).join("")}</div>
        <div class="dlg-ligne"><label class="fg-champ">Cible (facultative) <input type="text" inputmode="decimal" id="dlg-fars-cible" value="${modele?.cible ?? ""}" placeholder="ex. 90"></label>
        <label class="fg-champ">La cible est <select id="dlg-fars-sens"><option value="haut" ${modele?.sens !== "bas" ? "selected" : ""}>un minimum (plus haut = mieux)</option><option value="bas" ${modele?.sens === "bas" ? "selected" : ""}>un maximum (ex. décès)</option></select></label></div>
        <p class="note" id="dlg-fars-suggestion" aria-live="polite"></p>
      </section>
    </div>
    <footer class="dlg-f-pied"><span id="dlg-fars-message" role="status"></span><button type="button" class="fg-annuler" data-fermer>Annuler</button><button type="button" class="live-actualiser" id="dlg-fars-valider" disabled>${modele ? "Associer" : "Ajouter au suivi"}</button></footer>
  </form>`;
  document.body.appendChild(dialogue);
  dialogue.addEventListener("close", () => dialogue.remove());
  dialogue.querySelectorAll("[data-fermer]").forEach((b) => b.addEventListener("click", () => dialogue.close()));
  dialogue.showModal();

  const $ = (sel) => dialogue.querySelector(sel);
  const resultatsZone = $("#dlg-fars-resultats");
  let nomAuto = !modele?.nom;
  let programmeAuto = !modele?.programme;
  const surligner = (texte, q) => {
    const mots = sansAccents(q).split(/\s+/).filter((m) => m.length > 1);
    if (!mots.length) return echapper(texte);
    const base = sansAccents(texte);
    const marques = new Array(texte.length).fill(false);
    for (const m of mots) { let i = base.indexOf(m); while (i >= 0) { for (let k = i; k < i + m.length; k++) marques[k] = true; i = base.indexOf(m, i + m.length); } }
    let html = "";
    let ouvert = false;
    [...texte].forEach((c, i) => { if (marques[i] && !ouvert) { html += "<mark>"; ouvert = true; } if (!marques[i] && ouvert) { html += "</mark>"; ouvert = false; } html += echapper(c); });
    return ouvert ? `${html}</mark>` : html;
  };
  const afficher = (liste, q = "") => {
    $("#dlg-fars-compte").textContent = liste.length ? `${liste.length} indicateur${liste.length > 1 ? "s" : ""}${liste.length >= 60 ? " (affinez la recherche pour en voir d’autres)" : ""}` : "";
    resultatsZone.innerHTML = liste.length
      ? liste.map((brut) => {
        const i = { ...brut, displayName: brut.displayName || brut.id };
        const deja = suivis.includes(i.id);
        const groupes = (i.indicatorGroups || []).map((g) => g.displayName).slice(0, 2);
        return `<label class="dlg-carte${deja ? " deja" : ""}"><input type="radio" name="dlg-fars-ind" value="${i.id}" data-nom="${echapper(i.displayName)}" data-groupes="${echapper((i.indicatorGroups || []).map((g) => g.displayName).join("|"))}" ${deja ? "disabled" : ""}>
          <span class="dlg-carte-texte"><b>${surligner(i.displayName, q)}</b><small>${i.indicatorType?.displayName ? `<span class="dlg-badge">${echapper(i.indicatorType.displayName)}</span>` : ""}${groupes.map((g) => `<span class="dlg-badge dlg-badge-groupe">${echapper(g)}</span>`).join("")}${deja ? `<span class="dlg-badge dlg-badge-deja">Déjà suivi</span>` : ""}</small></span></label>`;
      }).join("")
      : `<p class="dlg-vide">Aucun indicateur trouvé. Essayez un autre mot, un code ou un groupe.</p>`;
  };
  const CHAMPS = "id,displayName,indicatorType[displayName],indicatorGroups[displayName]";
  let jetonRecherche = 0;
  const chercher = async (q) => {
    if (q.length < 2) return;
    const jeton = ++jetonRecherche;
    resultatsZone.innerHTML = `<p class="live-chargement">Recherche dans DHIS2…</p>`;
    try {
      // « identifiable:token » : chaque mot est cherché dans le nom, le code ou l'identifiant, dans n'importe quel ordre.
      let r = await lireDhis2("indicators.json", { fields: CHAMPS, filter: `identifiable:token:${q}`, pageSize: 60, order: "displayName:asc" }).catch(() => null);
      if (!r?.donnees?.indicators) r = await lireDhis2("indicators.json", { fields: CHAMPS, filter: `displayName:ilike:${q}`, pageSize: 60, order: "displayName:asc" });
      if (jeton === jetonRecherche) afficher(r.donnees?.indicators || [], q);
    } catch (erreur) { if (jeton === jetonRecherche) resultatsZone.innerHTML = erreurHtml(erreur); }
  };
  lireDhis2("indicatorGroups.json", { fields: "id,displayName", paging: "false" }).then((r) => {
    const groupes = (r.donnees?.indicatorGroups || []).sort((a, b) => a.displayName.localeCompare(b.displayName, "fr"));
    $("#dlg-fars-groupe").innerHTML = `<option value="">— Choisir un groupe (${groupes.length}) —</option>${groupes.map((g) => `<option value="${g.id}">${echapper(g.displayName)}</option>`).join("")}`;
  }).catch(() => { $("#dlg-fars-groupe").innerHTML = `<option value="">Groupes indisponibles</option>`; });
  if ($("#dlg-fars-recherche").value.trim()) chercher($("#dlg-fars-recherche").value.trim());
  setTimeout(() => $("#dlg-fars-recherche").focus(), 50);

  let minuterie = null;
  $("#dlg-fars-recherche").addEventListener("input", (e) => { $("#dlg-fars-groupe").value = ""; clearTimeout(minuterie); minuterie = setTimeout(() => chercher(e.target.value.trim()), 300); });
  $("#dlg-fars-groupe").addEventListener("change", async (e) => {
    if (!e.target.value) return;
    resultatsZone.innerHTML = `<p class="live-chargement">Lecture du groupe…</p>`;
    try {
      const r = await lireDhis2(`indicatorGroups/${e.target.value}.json`, { fields: `indicators[${CHAMPS}]` });
      afficher((r.donnees?.indicators || []).sort((a, b) => a.displayName.localeCompare(b.displayName, "fr")));
    } catch (erreur) { resultatsZone.innerHTML = erreurHtml(erreur); }
  });
  $("#dlg-fars-nom").addEventListener("input", () => { nomAuto = false; });
  $("#dlg-fars-programme").addEventListener("input", () => { programmeAuto = false; });
  $("#dlg-fars-puces-prog").addEventListener("click", (e) => {
    const b = e.target.closest("[data-programme]");
    if (!b) return;
    $("#dlg-fars-programme").value = b.dataset.programme;
    programmeAuto = false;
    dialogue.querySelectorAll("[data-programme]").forEach((x) => x.classList.toggle("actif", x === b));
  });

  // Choix d'un indicateur : nom repris, programme et sens suggérés, aperçu des 12 derniers mois.
  let jetonApercu = 0;
  resultatsZone.addEventListener("change", async (e) => {
    const radio = e.target.closest('input[name="dlg-fars-ind"]');
    if (!radio) return;
    $("#dlg-fars-valider").disabled = false;
    dialogue.querySelector('[data-etape="2"]').classList.add("actif");
    if (nomAuto) $("#dlg-fars-nom").value = radio.dataset.nom;
    const suggestions = [];
    const groupes = radio.dataset.groupes.split("|").filter(Boolean);
    const prog = programmes.find((p) => groupes.some((g) => sansAccents(g).includes(sansAccents(p))) || sansAccents(radio.dataset.nom).includes(sansAccents(p)));
    if (programmeAuto && prog) { $("#dlg-fars-programme").value = prog; dialogue.querySelectorAll("[data-programme]").forEach((x) => x.classList.toggle("actif", x.dataset.programme === prog)); suggestions.push(`programme « ${prog} » proposé d’après les groupes DHIS2`); }
    if (!modele && MOTS_MAXIMUM.test(sansAccents(radio.dataset.nom))) { $("#dlg-fars-sens").value = "bas"; suggestions.push("cible réglée comme un maximum (indicateur où moins, c’est mieux)"); }
    $("#dlg-fars-suggestion").textContent = suggestions.length ? `Suggestion : ${suggestions.join(" ; ")}. Vous pouvez modifier.` : "";
    const apercu = $("#dlg-fars-apercu");
    const jeton = ++jetonApercu;
    apercu.innerHTML = `<p class="live-chargement">Lecture des 12 derniers mois…</p>`;
    try {
      const r = await lireDhis2("analytics.json", { dimension: [`dx:${radio.value}`, `pe:${PERIODES_APERCU}`], filter: "ou:LEVEL-1", skipMeta: "false" });
      if (jeton !== jetonApercu) return;
      const lignes = lignesAnalytics(r.donnees).sort((a, b) => String(a.pe).localeCompare(String(b.pe)));
      const periodes = r.donnees?.metaData?.dimensions?.pe || lignes.map((l) => l.pe);
      const parPe = new Map(lignes.map((l) => [l.pe, Math.round(l.valeur * 10) / 10]));
      const serie = periodes.map((p) => parPe.get(p) ?? null);
      const dernierePe = [...periodes].reverse().find((p) => parPe.has(p));
      apercu.innerHTML = dernierePe
        ? `<div class="dlg-apercu-tete"><span>Dernière valeur DHIS2 (national)</span><strong>${nombre(parPe.get(dernierePe))}</strong><small>${echapper(libellePeriode(dernierePe))} · ${lignes.length} mois renseignés sur 12</small></div><div class="dlg-apercu-courbe">${miniCourbe(serie, { largeur: 320, hauteur: 64 })}</div>`
        : `<p class="live-nd">${NON_DISPONIBLE} sur les 12 derniers mois (niveau national).</p>`;
    } catch { if (jeton === jetonApercu) apercu.innerHTML = `<p class="note">Aperçu indisponible pour le moment.</p>`; }
  });
  $("#dlg-fars-valider").addEventListener("click", () => {
    const choisi = dialogue.querySelector('input[name="dlg-fars-ind"]:checked');
    const message = $("#dlg-fars-message");
    if (!choisi) { message.textContent = "Choisissez un indicateur dans la liste."; return; }
    const cibleTexte = $("#dlg-fars-cible").value.replace(",", ".").trim();
    if (cibleTexte && !Number.isFinite(Number(cibleTexte))) { message.textContent = "La cible doit être un nombre (ex. 90 ou 93,5)."; $("#dlg-fars-cible").focus(); return; }
    surValidation({
      uid: choisi.value,
      nom: $("#dlg-fars-nom").value.trim() || choisi.dataset.nom,
      programme: $("#dlg-fars-programme").value.trim() || "Autres",
      cible: cibleTexte ? Number(cibleTexte) : null,
      sens: $("#dlg-fars-sens").value === "bas" ? "bas" : "haut",
    });
    dialogue.close();
  });
}
