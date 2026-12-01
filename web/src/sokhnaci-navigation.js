// Ordres de navigation donnés à Sokhna Ci (voix ou clavier) : changer d'onglet, zoomer la carte sur une région
// ou un district, revenir à la vue nationale, lancer le mode TV. Un verbe d'action est exigé pour ne pas
// confondre un ordre avec une question (« l'évolution de Dakar » reste une question).
import { centrerDistrict, centrerRegion, afficherVueComplete } from "./map.js";
import { mettreEnEvidenceRegion } from "./region-map.js";
import { labelRegion, segment, toutesDistricts } from "./sokhnaci-dialogue.js";

const norm = (texte) => String(texte ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const contient = (q, nom) => { const n = norm(nom); return n.length >= 3 && ` ${q} `.includes(` ${n} `); };

// « va » seul ne suffit pas (« comment va Dakar Centre ? » est une question) : il faut « va vers / sur / à / dans ».
const VERBE_ALLER = /\b(vas? (vers|sur|a|au|dans)|aller (vers|sur|a|au|dans)|allons|allez|dirige toi|dirigez vous|dirige|ouvre|ouvrir|affiche|afficher|montre moi|passe (a|sur|dans|vers)|passons|emmene moi|amene moi|navigue|retourne (a|sur|vers|dans)|reviens (a|sur|vers|dans))\b/;
const ONGLETS = [
  { onglet: "vue", libelle: "Vue d’ensemble", motif: /\b(vue d ensemble|accueil|tableau de bord|page d accueil|synthese generale)\b/ },
  { onglet: "regions", libelle: "Régions et formulaires", motif: /\b(regions et formulaires|onglet regions?|onglet formulaires?)\b/ },
  { onglet: "evolution", libelle: "Évolution", motif: /\bevolution\b/ },
  { onglet: "districts", libelle: "Districts", motif: /\b(onglet districts?|liste des districts|vers les districts|aux districts)\b/ },
  { onglet: "qualite", libelle: "Qualité des données", motif: /\b(qualite|methode)\b/ },
  { onglet: "fars", libelle: "Indicateurs FARS", motif: /\b(fars|indicateurs fars|indicateurs du fars)\b/ },
  { onglet: "assistante", libelle: "Sokhna Ci AI", motif: /\b(sokhna ci ai|espace complet|espace sokhna|ton espace)\b/ },
];
// « centre » seul ne suffit pas (district « Dakar Centre ») : il faut « centre sur », « recentre », « zoome »…
const ZOOM = /\b(zoom\w*|agrandi\w*|rapproche toi|focus\w*|recentre\w*|centre(r|z)? (la carte )?sur|cadre(r|z)? sur)\b/;
const NATIONAL = /\b(dezoom\w*|vue nationale|tout le senegal|vue complete|carte complete|reviens a la vue nationale)\b/;
const VERBE_ACTION = /\b(ouvre|ouvrir|affiche|afficher|montre|montrer|va|vas|aller|navigue|naviguer|passe|passer|consulte|consulter|selectionne|selectionner|selection|choisis|choisissez|choisir|prends|prendre|filtre|filtrer|applique|appliquer|mets|met|mettre|mettes|veux|souhaite|utilise)\b/;
const MOIS = [
  [1, /\b(janvier|janv)\b/], [2, /\b(fevrier|fevr|fev)\b/], [3, /\bmars\b/], [4, /\b(avril|avr)\b/],
  [5, /\bmai\b/], [6, /\bjuin\b/], [7, /\b(juillet|juil)\b/], [8, /\baout\b/],
  [9, /\b(septembre|sept)\b/], [10, /\b(octobre|oct)\b/], [11, /\b(novembre|nov)\b/], [12, /\b(decembre|dec)\b/],
];
const MOIS_NOMS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

function periodeDemandee(q) {
  let annee = Number(q.match(/\b(20\d{2})\b/)?.[1] || new Date().getFullYear());
  const anneesMentionnees = [...new Set([...q.matchAll(/\b(20\d{2})\b/g)].map((m) => Number(m[1])))];
  const plusieursAnnees = anneesMentionnees.length > 1;
  if (/\b(mois dernier|dernier mois|mois precedent|ce mois|mois en cours|mois actuel)\b/.test(q)) {
    const date = new Date();
    date.setDate(1);
    if (/\b(mois dernier|dernier mois|mois precedent)\b/.test(q)) date.setMonth(date.getMonth() - 1);
    const numeroMois = date.getMonth() + 1;
    return { annees: [date.getFullYear()], mois: [numeroMois], periodicite: "M", libelle: MOIS_NOMS[numeroMois - 1] + " " + date.getFullYear() };
  }
  if (/\b(trimestre dernier|dernier trimestre|trimestre precedent|ce trimestre|trimestre en cours)\b/.test(q)) {
    const date = new Date();
    date.setDate(1);
    if (/\b(trimestre dernier|dernier trimestre|trimestre precedent)\b/.test(q)) date.setMonth(date.getMonth() - 3);
    const trimestreActuel = Math.floor(date.getMonth() / 3) + 1;
    return { annees: [date.getFullYear()], mois: [trimestreActuel * 3 - 2, trimestreActuel * 3 - 1, trimestreActuel * 3], periodicite: "T", libelle: trimestreActuel + (trimestreActuel === 1 ? "er" : "e") + " trimestre " + date.getFullYear() };
  }
  const trimestre = q.match(/\b(?:q|t|trim(?:estre)?)\s*([1-4])\b|\b(premier|deuxieme|troisieme|quatrieme)\s+trimestre\b/);
  if (plusieursAnnees && trimestre) return { invalide: true };
  if (trimestre) {
    const numero = Number(trimestre[1]) || ({ premier: 1, deuxieme: 2, troisieme: 3, quatrieme: 4 })[trimestre[2]];
    return { annees: [annee], mois: [(numero - 1) * 3 + 1, (numero - 1) * 3 + 2, numero * 3], periodicite: "T", libelle: `${numero}${numero === 1 ? "er" : "e"} trimestre ${annee}` };
  }
  const trouvees = MOIS.flatMap(([numero, motif]) => {
    const match = q.match(motif);
    return match ? [{ numero, position: match.index }] : [];
  }).sort((a, b) => a.position - b.position).map(({ numero }) => numero);
  if (plusieursAnnees && trouvees.length) return { invalide: true };
  const numerique = q.match(/\b(20\d{2})[-/ ](0?[1-9]|1[0-2])\b|\b(0?[1-9]|1[0-2])[-/ ](20\d{2})\b/);
  if (numerique && !trouvees.length) {
    annee = Number(numerique[1] || numerique[4] || annee);
    trouvees.push(Number(numerique[2] || numerique[3]));
  }
  if (trouvees.length) {
    let mois = [...new Set(trouvees)].sort((a, b) => a - b);
    if (plusieursAnnees && trouvees.length > 1 && /\b(de|entre)\b.*\b(a|jusqua|et)\b/.test(q)) return { invalide: true };
    if (trouvees.length > 1 && /\b(de|entre)\b.*\b(a|jusqua|et)\b/.test(q)) {
      const premier = trouvees[0], dernier = trouvees.at(-1);
      if (dernier >= premier) mois = Array.from({ length: dernier - premier + 1 }, (_, i) => premier + i);
    }
    const noms = MOIS_NOMS;
    return { annees: [annee], mois, periodicite: "M", libelle: mois.map((n) => `${noms[n - 1]}`).join(", ") + ` ${annee}` };
  }
  if (/\b20\d{2}\b/.test(q)) return { annees: anneesMentionnees.length ? anneesMentionnees.slice(0, 2) : [annee], mois: Array.from({ length: 12 }, (_, i) => i + 1), periodicite: "A", libelle: (anneesMentionnees.length > 1 ? "les années " : "l’année ") + (anneesMentionnees.length ? anneesMentionnees.slice(0, 2).join(" et ") : annee) };
  return null;
}

function commandeQualiteFiltree(q, model) {
  const ongletQualiteActif = document.querySelector('[role="tab"][aria-selected="true"]')?.dataset.tab === "qualite";
  if (!model || (!/\b(qualite|completude)\b/.test(q) && !ongletQualiteActif) || !VERBE_ACTION.test(q)) return null;
  const demandeDistrict = /\bdistricts?\b/.test(q);
  const districts = toutesDistricts(model).filter((d) => d.uid && contient(q, d.nom));
  const region = (model.toutesRegions || []).find((r) => contient(q, labelRegion(r.nom)));
  const candidats = region ? districts.filter((d) => norm(d.region) === norm(region.nom)) : districts;
  if (periodeDemandee(q)?.invalide) return { type: "qualite-periode-preciser" };
  if (demandeDistrict && !candidats.length) return { type: "qualite-preciser-district" };
  if (candidats.length > 1) {
    return { type: "qualite-district-ambigu", noms: candidats.map((d) => `${d.nom} (${labelRegion(d.region)})`) };
  }
  if (!demandeDistrict && !candidats.length && !periodeDemandee(q)) return null;
  const district = candidats[0] || null;
  return { type: "qualite-filtres", district: district ? { uid: district.uid, nom: district.nom, region: labelRegion(district.region) } : null, periode: periodeDemandee(q) };
}

// Renvoie l'ordre reconnu, ou null si le texte n'est pas un ordre de navigation.
export function commandeNavigation(texte, model) {
  const q = norm(texte);
  if (!q || q.split(" ").length > 30) return null;
  const filtresQualite = commandeQualiteFiltree(q, model);
  if (filtresQualite) return filtresQualite;
  if (/\b(mode tv|diaporama)\b/.test(q) && /\b(passe|lance|active|ouvre|demarre|mets|mode tv)\b/.test(q)) return { type: "tv" };
  if (NATIONAL.test(q)) return { type: "national" };
  if (ZOOM.test(q) && model) {
    const regions = (model.toutesRegions || []).filter((r) => contient(q, labelRegion(r.nom)));
    const districts = toutesDistricts(model).filter((d) => contient(q, d.nom)).sort((a, b) => norm(b.nom).length - norm(a.nom).length);
    const parleDistrict = /\bdistricts?\b/.test(q);
    const homonyme = (d) => regions.some((r) => norm(labelRegion(r.nom)) === norm(d.nom));
    const district = districts.find((d) => !homonyme(d) || parleDistrict);
    if (district && (parleDistrict || !regions.length)) return { type: "district", district };
    if (regions[0]) return { type: "region", region: regions[0] };
    if (/\b(carte|fond de carte)\b/.test(q)) return { type: "carte" };
  }
  if (VERBE_ALLER.test(q) || /\bonglet\b/.test(q)) {
    const cible = ONGLETS.find((o) => o.motif.test(q));
    if (cible) return { type: "onglet", ...cible };
  }
  return null;
}

const attendre = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function ongletActif() { return document.querySelector('[role="tab"][aria-selected="true"]')?.dataset.tab || "vue"; }
async function allerA(onglet) {
  if (ongletActif() === onglet) return;
  document.querySelector(`[role="tab"][data-tab="${onglet}"]`)?.click();
  await attendre(250); // le temps que l'onglet et ses cartes soient dessinés
}
function montrerCartes() {
  document.getElementById("carte")?.closest(".card")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
}

// Exécute l'ordre et renvoie la phrase que Sokhna Ci prononce.
export async function executerNavigation(commande) {
  if (commande.type === "qualite-filtres") {
    document.dispatchEvent(new CustomEvent("completude:qualite-filtres", { detail: commande }));
    const district = commande.district ? `pour le district de ${commande.district.nom}` : "avec les filtres géographiques actuels";
    const periode = commande.periode ? ` sur ${commande.periode.libelle}` : " sur la période actuelle";
    return { emotion: "souriante", segments: [Object.assign(segment(`J’ouvre Qualité ${district}${periode}.`, "pointer_ecran"), { cible: "#ql-filtres" })] };
  }
  if (commande.type === "qualite-preciser-district") {
    return { emotion: "neutre", segments: [segment("Quel district souhaitez-vous sélectionner ? Donnez-moi son nom tel qu’il apparaît dans la liste DHIS2.", "inclinaison_ecoute")] };
  }
  if (commande.type === "qualite-periode-preciser") {
    return { emotion: "neutre", segments: [segment("Cette période traverse deux années et les filtres Qualité appliquent les mêmes mois à chaque année. Donnez-moi les mois à retenir, ou choisissez une seule année.", "inclinaison_ecoute")] };
  }
  if (commande.type === "qualite-district-ambigu") {
    return { emotion: "neutre", segments: [segment(`J’ai trouvé plusieurs districts portant ce nom : ${commande.noms.join(", ")}. Lequel souhaitez-vous ?`, "inclinaison_ecoute")] };
  }
  if (commande.type === "tv") {
    document.getElementById("btn-tv")?.click();
    return { emotion: "souriante", segments: [segment("Je lance le mode TV.", "pointer_ecran")] };
  }
  if (commande.type === "onglet") {
    await allerA(commande.onglet);
    return { emotion: "souriante", segments: [segment(`Voici l’onglet ${commande.libelle}.`, "pointer_ecran")] };
  }
  await allerA("vue");
  montrerCartes();
  if (commande.type === "national" || commande.type === "carte") {
    afficherVueComplete();
    return { emotion: "neutre", segments: [segment("Voici la carte de tout le Sénégal.", "geste_ouvert")] };
  }
  if (commande.type === "region") {
    const ok = centrerRegion(commande.region.nom);
    mettreEnEvidenceRegion(commande.region.nom);
    return { emotion: "neutre", segments: [segment(ok ? `Je zoome sur la région de ${labelRegion(commande.region.nom)}.` : `La carte de la région de ${labelRegion(commande.region.nom)} n’est pas disponible pour le moment.`, "pointer_ecran")] };
  }
  const { district } = commande;
  const ok = centrerDistrict(district.region, district.nom);
  mettreEnEvidenceRegion(district.region);
  return { emotion: "neutre", segments: [segment(ok ? `Je zoome sur le district de ${district.nom}, région de ${labelRegion(district.region)}.` : `Le contour du district de ${district.nom} n’est pas disponible sur la carte.`, "pointer_ecran")] };
}
