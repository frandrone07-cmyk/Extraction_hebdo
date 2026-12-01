// Cibles visuelles pour les réponses à une question explicite. Les situations générales
// n'utilisent pas cette fonction : elles restent lisibles sans faire défiler toute la page.
import { labelRegion, toutesDistricts } from "./sokhnaci-dialogue.js";

const normaliser = (texte) => String(texte ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const contient = (texte, terme) => {
  const cible = normaliser(terme);
  return cible.length > 2 && (" " + normaliser(texte) + " ").includes(" " + cible + " ");
};

export function ciblePourQuestion(question, model = null) {
  const q = normaliser(question);
  if (/\b(qualite|fars|indicateurs? de performance)\b/.test(q)) return null;
  if (/\b(district|districts)\b/.test(q)) return "#carte";
  if (/\b(region|regions|drs)\b/.test(q)) return "#carte-regions";
  if (/\b(carte|territoire)\b/.test(q)) return "#carte";
  if (/\b(evolution|tendance|progression|variation|historique|courbe)\b/.test(q)) return "#ch-evo-globale";
  if (/\b(formulaire|saisie|donnees? manquantes?|absence|vides?)\b/.test(q)) return ".bilan-manquants";
  if (/\b(relance|priorite|retard|en retard)\b/.test(q)) return ".grid3 > .card:nth-child(1)";
  if (/\b(seuil|critique|surveiller|conforme|repartition|rouge|orange|vert)\b/.test(q)) return "#ch-statuts";
  if (model) {
    const district = toutesDistricts(model).filter((d) => d.uid && contient(q, d.nom)).sort((a, b) => b.nom.length - a.nom.length)[0];
    if (district) return "#carte";
    const region = (model.toutesRegions || []).find((r) => contient(q, labelRegion(r.nom)));
    if (region) return "#carte-regions";
  }
  if (/\b(taux|completude|moyenne|pourcentage|indicateur)\b/.test(q)) return ".grid-kpi > :nth-child(1)";
  return null;
}

export function ajouterCibleQuestion(dialogue, question, model = null) {
  const cible = ciblePourQuestion(question, model);
  if (!cible || !dialogue?.segments) return dialogue;
  return { ...dialogue, segments: dialogue.segments.map((segment) => segment.cible ? segment : { ...segment, cible }) };
}
