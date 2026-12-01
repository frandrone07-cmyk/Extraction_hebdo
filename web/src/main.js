import { chargerDonnees, construireModele, optionsPour } from "./data.js";
import { ecrireEtatHash, lireEtatHash, lireTheme, appliquerTheme, basculerTheme } from "./state.js";
import { basculerThemeCarte } from "./map.js";
import { initDrawer } from "./drawer.js";
import { demarrerDiaporama } from "./slideshow.js";
import { assistanteTVAutorisee, creerAssistanteTV } from "./sokhnaci-tv.js";
import { annoncerNouvelleExtraction, initSokhnaci, majPresentatrice, mettreAJourSokhnaci, replierSokhnaci, rattacherAvatarWidget } from "./sokhnaci.js";
import { initTrigger } from "./trigger.js";
import { remplirMultiChoix, SEP, valeursDe } from "./multi-choix.js";
import {
  renderVue, apresRenduVue,
  renderRegions, apresRenduRegions,
  renderEvolution, apresRenduEvolution,
  renderDistricts, apresRenduDistricts,
  renderQualite, apresRenduQualite,
} from "./tabs.js";
import { apresRenduEspace, poserDansEspace, renderEspace } from "./sokhnaci-espace.js";
import { apresRenduFars, renderFars } from "./page-fars.js";
import { enregistrerFiltres, filtresCourants } from "./pages-live.js";

const RENDUS = {
  vue: { render: renderVue, apres: apresRenduVue },
  regions: { render: renderRegions, apres: apresRenduRegions },
  evolution: { render: renderEvolution, apres: apresRenduEvolution },
  districts: { render: renderDistricts, apres: apresRenduDistricts },
  qualite: { render: renderQualite, apres: apresRenduQualite },
  fars: { render: renderFars, apres: apresRenduFars },
  assistante: { render: renderEspace, apres: apresRenduEspace },
};
const SELECTORS = {
  extraction: "sel-extraction",
  comparaison: "sel-comparaison",
  region: "sel-region",
  periode: "sel-periode",
  formulaire: "sel-formulaire",
};
const REINITIALISER_APRES_RECHARGEMENT = performance.getEntriesByType("navigation")[0]?.type === "reload";

// F5 réinitialise la vue : le navigateur ne doit pas restaurer l'ancienne position de défilement après coup.
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
if (REINITIALISER_APRES_RECHARGEMENT) {
  history.replaceState(null, "", `${location.pathname}${location.search}`);
}

let donnees = null;
let modeleCourant = null;
let themeCourant = null;
let ongletCourant = "vue";
let stateCourant = {};
let toastTimer = null;
let sokhnaciInitialise = false;
let periodeChoisie = false;

function echapper(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
}
function formaterDate(value) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}
function optionsSelect(select, items, selectedValue) {
  select.innerHTML = items.map(({ value, label }) => `<option value="${echapper(value)}">${echapper(label)}</option>`).join("");
  if (items.some((item) => item.value === selectedValue)) select.value = selectedValue;
  else select.value = items[0]?.value ?? "";
}
function weeksBefore(week) {
  const index = donnees.snapshot.semaines.indexOf(week);
  return donnees.snapshot.semaines.slice(0, index).reverse();
}
function filtresValides(week, requested) {
  const available = optionsPour(donnees.snapshot, week);
  // Plusieurs valeurs possibles par filtre (séparées par « | ») : on garde celles qui existent dans l'extraction.
  const garder = (texte, liste, tous = "") => valeursDe(texte, tous).filter((v) => liste.some((item) => item.value === v)).join(SEP);
  const periodes = garder(requested.periode, available.periodes, "*");
  const period = requested.periode === "*" ? "*" : periodes || available.periodes.at(-1)?.value || "*";
  return {
    extraction: week,
    comparaison: requested.comparaison === "none" ? "none" : weeksBefore(week).includes(requested.comparaison) ? requested.comparaison : weeksBefore(week)[0] || "none",
    region: garder(requested.region, available.regions),
    periode: period,
    formulaire: garder(requested.formulaire, available.formulaires),
  };
}
function remplirFiltres(filters) {
  const snapshot = donnees.snapshot;
  const weeks = [...snapshot.semaines].reverse();
  optionsSelect(document.getElementById(SELECTORS.extraction), weeks.map((week) => ({ value: week, label: formaterDate(week) })), filters.extraction);
  const comparisons = [{ value: "none", label: "Aucune comparaison" }, ...weeksBefore(filters.extraction).map((week) => ({ value: week, label: formaterDate(week) }))];
  optionsSelect(document.getElementById(SELECTORS.comparaison), comparisons, filters.comparaison);
  const options = optionsPour(snapshot, filters.extraction);
  // Cases à cocher : plusieurs régions, mois ou formulaires à comparer ou afficher.
  remplirMultiChoix(document.getElementById(SELECTORS.region), options.regions, filters.region, { tous: "Toutes les régions", unite: "régions", etiquette: "Régions" });
  const periodesTriees = [...options.periodes].sort((a, b) => a.value.localeCompare(b.value));
  remplirMultiChoix(document.getElementById(SELECTORS.periode), periodesTriees, filters.periode, { tous: "Toutes les périodes", valeurTous: "*", unite: "mois", etiquette: "Périodes DHIS2" });
  remplirMultiChoix(document.getElementById(SELECTORS.formulaire), options.formulaires, filters.formulaire, { tous: "Tous les formulaires", unite: "formulaires", etiquette: "Formulaires" });
}
function afficherOnglet(name) {
  const content = document.getElementById("contenu");
  const definition = RENDUS[name] || RENDUS.vue;
  ongletCourant = RENDUS[name] ? name : "vue";
  content.innerHTML = definition.render(modeleCourant);
  if (definition.apres) definition.apres(modeleCourant, themeCourant);
  if (ongletCourant !== "vue") replierSokhnaci();
  document.body.classList.toggle("sna-actif", ongletCourant === "assistante");
  if (ongletCourant !== "assistante") rattacherAvatarWidget();
  majPresentatrice();
  content.setAttribute("aria-busy", "false");
  document.querySelectorAll('[role="tab"][data-tab]').forEach((button) => {
    const active = button.dataset.tab === ongletCourant;
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  });
  ecrireEtatHash({ tab: ongletCourant });
}
// Changement d'onglet par l'utilisateur : la page revient au début de l'onglet (barre des onglets en haut de
// l'écran) au lieu de rester défilée vers le bas, là où se trouvait l'onglet précédent.
function revenirAuDebutDeLOnglet() {
  const barre = document.querySelector(".tabs-wrap");
  if (!barre) return;
  const haut = barre.getBoundingClientRect().top + window.scrollY - 4; // 4 px : la bande du drapeau, fixée en haut
  if (window.scrollY > haut) window.scrollTo({ top: haut, behavior: "instant" });
}
function afficherToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("on"), 2300);
}
async function chargerLienExport() {
  const lien = document.querySelector(".export-link");
  lien.addEventListener("click", (event) => {
    if (lien.getAttribute("aria-disabled") === "true") {
      event.preventDefault();
      afficherToast("Le fichier Excel n’est pas encore disponible.");
    }
  });
  try {
    const response = await fetch("data/export.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`data/export.json → HTTP ${response.status}`);
    const { fichier } = await response.json();
    if (typeof fichier !== "string" || !/^Situation_completude_par_region_\d{2}_\d{2}_\d{4}\.xlsx$/.test(fichier)) {
      throw new Error("Nom de fichier Excel invalide dans data/export.json.");
    }
    lien.href = `https://raw.githubusercontent.com/frandrone07-cmyk/Extraction_hebdo/master/data/exports/${encodeURIComponent(fichier)}`;
    lien.removeAttribute("aria-disabled");
    lien.title = "Télécharger l’Excel daté de la dernière extraction";
  } catch (error) {
    console.error("Lien de téléchargement Excel indisponible", error);
    lien.setAttribute("aria-disabled", "true");
    lien.title = "Le fichier Excel n’est pas encore disponible";
  }
}
function mettreAJourEntete() {
  const week = modeleCourant.semaineCle;
  document.getElementById("sous-titre").textContent = week ? formaterDate(week) : "Aucune donnée disponible";
  document.getElementById("footer-genere").textContent = donnees.latest.genere_le
    ? new Date(donnees.latest.genere_le).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })
    : "—";
  const generatedAt = donnees.latest.genere_le ? new Date(donnees.latest.genere_le) : null;
  if (!generatedAt) return;
  const ageDays = (Date.now() - generatedAt.getTime()) / 86400000;
  const banner = document.getElementById("banniere-fraicheur");
  if (ageDays > 8) {
    banner.hidden = false;
    banner.textContent = `Les dernières données publiées datent du ${generatedAt.toLocaleDateString("fr-FR")}. Vérifiez l’exécution de l’extraction hebdomadaire.`;
  } else banner.hidden = true;
}
function verifierDependances() {
  const absentes = [];
  if (typeof Chart === "undefined") absentes.push("graphiques Chart.js");
  if (typeof L === "undefined") absentes.push("carte Leaflet");
  const banner = document.getElementById("banniere-dependances");
  banner.hidden = absentes.length === 0;
  if (absentes.length) banner.textContent = `Les ${absentes.join(" et ")} ne sont pas chargés. Vérifiez la connexion Internet pour afficher toutes les visualisations.`;
}
function rafraichir(filters, { writeHash = true } = {}) {
  const validated = filtresValides(filters.extraction || donnees.latest.semaine_cle, filters);
  remplirFiltres(validated);
  const selected = Object.fromEntries(Object.entries(SELECTORS).map(([key, id]) => [key, document.getElementById(id).value]));
  modeleCourant = construireModele(donnees.snapshot, selected.extraction, selected.comparaison, {
    region: selected.region,
    periode: selected.periode,
    periodeAuto: !periodeChoisie,
    formulaire: selected.formulaire,
  }, donnees.evolution, donnees.geo, donnees.geoRegions);
  stateCourant = { ...stateCourant, ...selected };
  mettreAJourEntete();
  if (sokhnaciInitialise) mettreAJourSokhnaci(modeleCourant);
  if (writeHash) ecrireEtatHash({ ...selected, tab: ongletCourant });
  afficherOnglet(ongletCourant);
}
function selectionInitiale() {
  const hash = REINITIALISER_APRES_RECHARGEMENT ? {} : lireEtatHash();
  const week = donnees.snapshot.semaines.includes(hash.extraction) ? hash.extraction : donnees.latest.semaine_cle;
  stateCourant = filtresValides(week, hash);
  ongletCourant = RENDUS[hash.tab] ? hash.tab : "vue";
  rafraichir(stateCourant, { writeHash: false });
  if (REINITIALISER_APRES_RECHARGEMENT) requestAnimationFrame(() => window.scrollTo(0, 0));
}
function initTabs() {
  document.addEventListener("sokhnaci:ouvrir-espace", (evenement) => {
    ongletCourant = "assistante";
    afficherOnglet("assistante");
    poserDansEspace(evenement.detail?.question || "");
  });
  document.addEventListener("completude:qualite-filtres", (evenement) => {
    const commande = evenement.detail || {};
    const filtres = filtresCourants();
    if (commande.district?.uid) {
      filtres.niveau = "district";
      filtres.unites = [commande.district.uid];
    }
    if (commande.periode) {
      filtres.annees = commande.periode.annees;
      filtres.mois = commande.periode.mois;
      filtres.periodicite = commande.periode.periodicite;
    }
    enregistrerFiltres(filtres);
    ongletCourant = "qualite";
    afficherOnglet(ongletCourant);
    revenirAuDebutDeLOnglet();
  });
  document.querySelectorAll('[role="tab"][data-tab]').forEach((button) => {
    button.addEventListener("click", () => { ongletCourant = button.dataset.tab; afficherOnglet(ongletCourant); revenirAuDebutDeLOnglet(); });
    button.addEventListener("keydown", (event) => {
      if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const buttons = [...document.querySelectorAll('[role="tab"][data-tab]')];
      const index = buttons.indexOf(button);
      const target = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowRight" ? 1 : buttons.length - 1)) % buttons.length;
      buttons[target].focus();
      buttons[target].click();
    });
  });
}
function initFilters() {
  Object.entries(SELECTORS).forEach(([key, id]) => {
    document.getElementById(id).addEventListener("change", () => {
      const requested = Object.fromEntries(Object.entries(SELECTORS).map(([name, selectorId]) => [name, document.getElementById(selectorId).value]));
      if (key === "periode") periodeChoisie = true;
      if (key === "extraction") {
        requested.comparaison = weeksBefore(requested.extraction)[0] || "none";
        requested.periode = "latest";
        periodeChoisie = false;
      }
      rafraichir(requested);
    });
  });
  document.getElementById("btn-reset").addEventListener("click", () => {
    ongletCourant = "vue";
    periodeChoisie = false;
    rafraichir({ extraction: donnees.latest.semaine_cle, comparaison: "none", region: "", periode: "latest", formulaire: "" });
  });
  window.addEventListener("completude:filter", (event) => {
    rafraichir({ ...stateCourant, ...event.detail });
  });
}
function initActions() {
  document.getElementById("btn-theme").addEventListener("click", () => {
    themeCourant = basculerTheme();
    const button = document.getElementById("btn-theme");
    const label = themeCourant === "dark" ? "Activer le thème clair" : "Activer le thème sombre";
    button.setAttribute("aria-label", label);
    button.title = label;
    basculerThemeCarte(themeCourant);
    afficherOnglet(ongletCourant);
  });
  document.getElementById("btn-imprimer").addEventListener("click", () => window.print());
  document.getElementById("btn-lien").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(location.href); afficherToast("Lien de partage copié."); }
    catch { afficherToast("Copiez l’adresse affichée dans votre navigateur."); }
  });
  document.getElementById("btn-tv").addEventListener("click", () => {
    demarrerDiaporama(modeleCourant, { refresh: actualiserPendantDiaporama, close: () => afficherOnglet(ongletCourant), assistante: assistanteTVAutorisee() ? creerAssistanteTV() : null });
  });
}
function synchroniserHash() {
  const hash = lireEtatHash();
  const week = donnees.snapshot.semaines.includes(hash.extraction) ? hash.extraction : donnees.latest.semaine_cle;
  stateCourant = filtresValides(week, hash);
  ongletCourant = RENDUS[hash.tab] ? hash.tab : "vue";
  rafraichir(stateCourant, { writeHash: false });
}

async function actualiserPendantDiaporama() {
  const previousLatest = donnees.latest.semaine_cle;
  const selectedWasLatest = stateCourant.extraction === previousLatest;
  const newData = await chargerDonnees();
  const requestedWeek = selectedWasLatest ? newData.latest.semaine_cle : stateCourant.extraction;
  const requestedFilters = { ...stateCourant, extraction: requestedWeek };
  if (selectedWasLatest && requestedWeek !== previousLatest) {
    requestedFilters.comparaison = previousLatest;
    requestedFilters.periode = "latest";
  }
  donnees = newData;
  stateCourant = filtresValides(requestedWeek, requestedFilters);
  remplirFiltres(stateCourant);
  const selected = Object.fromEntries(Object.entries(SELECTORS).map(([key, id]) => [key, document.getElementById(id).value]));
  stateCourant = { ...stateCourant, ...selected };
  modeleCourant = construireModele(donnees.snapshot, selected.extraction, selected.comparaison, {
    region: selected.region,
    periode: selected.periode,
    periodeAuto: !periodeChoisie,
    formulaire: selected.formulaire,
  }, donnees.evolution, donnees.geo, donnees.geoRegions);
  mettreAJourEntete();
  if (sokhnaciInitialise) mettreAJourSokhnaci(modeleCourant);
  ecrireEtatHash({ ...selected, tab: ongletCourant });
  return modeleCourant;
}

// Mise à jour automatique : l'extraction a lieu chaque lundi à minuit. La page ouverte vérifie régulièrement
// (et à chaque retour sur l'onglet) si une nouvelle extraction est publiée, se met à jour et Sokhna Ci l'annonce.
let verificationEnCours = false;
async function verifierNouvelleExtraction() {
  if (!donnees || verificationEnCours || document.hidden || document.body.classList.contains("tv")) return;
  verificationEnCours = true;
  try {
    const reponse = await fetch("data/latest.json", { cache: "no-cache" });
    if (!reponse.ok) return;
    const { semaine_cle: semaine } = await reponse.json();
    if (!semaine || semaine === donnees.latest.semaine_cle) return;
    await actualiserPendantDiaporama();
    afficherOnglet(ongletCourant);
    afficherToast(`Nouvelle extraction du ${formaterDate(semaine)} : le tableau de bord est à jour.`);
    annoncerNouvelleExtraction(modeleCourant);
  } catch { /* réseau indisponible : nouvel essai au prochain passage */ } finally {
    verificationEnCours = false;
  }
}

async function init() {
  themeCourant = appliquerTheme(lireTheme());
  const themeLabel = themeCourant === "dark" ? "Activer le thème clair" : "Activer le thème sombre";
  document.getElementById("btn-theme").setAttribute("aria-label", themeLabel);
  document.getElementById("btn-theme").title = themeLabel;
  initDrawer();
  initTabs();
  initActions();
  initTrigger();
  chargerLienExport();
  try {
    donnees = await chargerDonnees();
  } catch (error) {
    const content = document.getElementById("contenu");
    content.setAttribute("aria-busy", "false");
    content.innerHTML = `<section class="card"><h2>Les données ne sont pas disponibles</h2><p class="note">${echapper(error.message)}. Réessayez dans quelques instants.</p></section>`;
    return;
  }
  initFilters();
  selectionInitiale();
  verifierDependances();
  initSokhnaci(modeleCourant);
  sokhnaciInitialise = true;
  if (ongletCourant !== "vue") replierSokhnaci();
  const tvParams = new URLSearchParams(location.hash.slice(1));
  if (tvParams.has("tv")) {
    demarrerDiaporama(modeleCourant, {
      initialSlide: Number(tvParams.get("tv")) || 0,
      refresh: actualiserPendantDiaporama,
      close: () => afficherOnglet(ongletCourant),
      assistante: assistanteTVAutorisee() ? creerAssistanteTV() : null,
    });
  }
  window.addEventListener("hashchange", synchroniserHash);
  setInterval(verifierNouvelleExtraction, 5 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") verifierNouvelleExtraction(); });
  window.addEventListener("online", verifierNouvelleExtraction);
  window.__verifierNouvelleExtraction = verifierNouvelleExtraction; // utilisé par les tests automatisés
}

init();
