// « Ajouter un formulaire » : choix des formulaires DHIS2 suivis (liste /api/dataSets avec recherche), renommage,
// ordre, retrait. La liste est gardée dans le navigateur (aucun code PIN) et sert à la complétude, à la qualité
// des données et aux exports. Par défaut : les formulaires de l'extraction hebdomadaire. Rien n'est écrit dans DHIS2.
import { lireDhis2 } from "./dhis2-client.js";
import { echapper, erreurHtml } from "./pages-live.js";
import { enregistrerFormulaires, formulairesSuivis, reinitialiserFormulaires } from "./suivi-local.js";

export function nettoyerFormulaires(liste) {
  return liste.filter((f) => /^[A-Za-z0-9]{11}$/.test(f.uid)).map((f, ordre) => ({ uid: f.uid, nom: String(f.nom || "").trim().slice(0, 120) || f.uid, ordre }));
}

const PERIODICITES_FR = { Daily: "Journalier", Weekly: "Hebdomadaire", Monthly: "Mensuel", BiMonthly: "Bimestriel", Quarterly: "Trimestriel", SixMonthly: "Semestriel", Yearly: "Annuel", FinancialJuly: "Annuel (juillet)", FinancialOct: "Annuel (octobre)" };
const sansAccents = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export async function ouvrirGestionFormulaires(apresEnregistrement) {
  document.getElementById("dlg-formulaires")?.remove();
  const dialogue = document.createElement("dialog");
  dialogue.id = "dlg-formulaires";
  dialogue.className = "live-dialogue dlg-moderne";
  dialogue.setAttribute("aria-labelledby", "dlg-formulaires-titre");
  dialogue.innerHTML = `<form method="dialog" class="live-dialogue-corps">
    <header class="dlg-tete"><div><p class="eyebrow">RAPPORTS DHIS2</p><h2 id="dlg-formulaires-titre">Formulaires suivis</h2></div><button type="button" class="icon-button" data-fermer aria-label="Fermer">×</button></header>
    <div id="dlg-f-contenu"><p class="live-chargement">Chargement de la liste des formulaires DHIS2…</p></div>
  </form>`;
  document.body.appendChild(dialogue);
  dialogue.addEventListener("close", () => dialogue.remove());
  dialogue.querySelector("[data-fermer]").addEventListener("click", () => dialogue.close());
  dialogue.showModal();

  const contenu = dialogue.querySelector("#dlg-f-contenu");
  let disponibles;
  try {
    const r = await lireDhis2("dataSets.json", { fields: "id,displayName,periodType,dataSetElements~size", paging: "false" });
    disponibles = (r.donnees?.dataSets || []).map((d) => ({ uid: d.id, nom: d.displayName, periodicite: d.periodType || "", champs: d.dataSetElements })).sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
  } catch (erreur) {
    contenu.innerHTML = erreurHtml(erreur);
    return;
  }
  let choisis = nettoyerFormulaires(formulairesSuivis());
  let filtrePeriodicite = "";
  let seulementSuivis = false;
  const comptes = disponibles.reduce((m, d) => m.set(d.periodicite, (m.get(d.periodicite) || 0) + 1), new Map());
  const periodicites = [...comptes.keys()].sort((a, b) => comptes.get(b) - comptes.get(a));

  contenu.innerHTML = `<div class="dlg-f-grille">
      <section class="dlg-colonne"><h3>Formulaires DHIS2 <span class="dlg-compte-total">${disponibles.length}</span></h3>
        <div class="dlg-recherche"><span aria-hidden="true">⌕</span><input type="search" id="dlg-f-recherche" placeholder="Rechercher un formulaire (mots, sans accents)…" aria-label="Rechercher un formulaire" autocomplete="off"></div>
        <div class="dlg-puces" role="group" aria-label="Filtrer par périodicité"><button type="button" class="dlg-puce actif" data-periodicite="">Tous <small>${disponibles.length}</small></button>${periodicites.map((p) => `<button type="button" class="dlg-puce" data-periodicite="${echapper(p)}">${echapper(PERIODICITES_FR[p] || p || "Autre")} <small>${comptes.get(p)}</small></button>`).join("")}</div>
        <label class="dlg-bascule"><input type="checkbox" id="dlg-f-suivis"> Afficher seulement les formulaires suivis</label>
        <p class="dlg-compte" id="dlg-f-compte" aria-live="polite"></p>
        <div class="dlg-resultats" id="dlg-f-liste" role="group" aria-label="Formulaires DHIS2"></div></section>
      <section class="dlg-colonne"><h3>Suivis, dans l’ordre d’affichage <span class="dlg-compte-total" id="dlg-f-nb">0</span></h3>
        <p class="note">Glissez une ligne (⋮⋮) ou utilisez ↑ ↓ pour changer l’ordre ; modifiez le nom affiché si besoin.</p>
        <ol id="dlg-f-choisis" class="dlg-f-choisis"></ol></section>
    </div>
    <footer class="dlg-f-pied"><button type="button" class="fg-lien" id="dlg-f-defaut">Rétablir les formulaires de l’extraction hebdomadaire</button><span id="dlg-f-message" role="status"></span><button type="button" class="fg-annuler" data-annuler>Annuler</button><button type="button" class="live-actualiser" id="dlg-f-enregistrer">Appliquer</button></footer>`;

  const surligner = (texte, q) => {
    if (!q) return echapper(texte);
    const i = sansAccents(texte).indexOf(q);
    return i < 0 ? echapper(texte) : `${echapper(texte.slice(0, i))}<mark>${echapper(texte.slice(i, i + q.length))}</mark>${echapper(texte.slice(i + q.length))}`;
  };
  const dessinerListe = () => {
    const brut = contenu.querySelector("#dlg-f-recherche").value.trim();
    const mots = sansAccents(brut).split(/\s+/).filter(Boolean);
    const visibles = disponibles.filter((d) => (!filtrePeriodicite || d.periodicite === filtrePeriodicite)
      && (!seulementSuivis || choisis.some((f) => f.uid === d.uid))
      && mots.every((m) => sansAccents(d.nom).includes(m)));
    contenu.querySelector("#dlg-f-compte").textContent = `${visibles.length} formulaire${visibles.length > 1 ? "s" : ""} affiché${visibles.length > 1 ? "s" : ""}`;
    contenu.querySelector("#dlg-f-liste").innerHTML = visibles.length ? visibles.map((d) => {
      const suivi = choisis.some((f) => f.uid === d.uid);
      return `<label class="dlg-carte${suivi ? " choisi" : ""}"><input type="checkbox" name="dlg-f-ds" value="${d.uid}" ${suivi ? "checked" : ""}>
        <span class="dlg-carte-texte"><b>${surligner(d.nom, mots.length === 1 ? mots[0] : "")}</b><small><span class="dlg-badge">${echapper(PERIODICITES_FR[d.periodicite] || d.periodicite || "—")}</span>${d.champs ? `<span class="dlg-badge dlg-badge-groupe">${d.champs} champ${d.champs > 1 ? "s" : ""}</span>` : ""}${suivi ? `<span class="dlg-badge dlg-badge-ok">Suivi</span>` : ""}</small></span></label>`;
    }).join("") : `<p class="dlg-vide">Aucun formulaire ne correspond.</p>`;
  };
  const dessinerChoisis = () => {
    const zone = contenu.querySelector("#dlg-f-choisis");
    contenu.querySelector("#dlg-f-nb").textContent = choisis.length;
    zone.innerHTML = choisis.length ? choisis.map((f, i) => `<li data-index="${i}" draggable="true">
        <span class="dlg-poignee" aria-hidden="true" title="Glisser pour déplacer">⋮⋮</span><span class="dlg-rang">${i + 1}</span>
        <input type="text" value="${echapper(f.nom)}" aria-label="Nom affiché pour ${echapper(f.nom)}" data-renommer="${i}">
        <button type="button" data-monter="${i}" aria-label="Monter ${echapper(f.nom)}" ${i === 0 ? "disabled" : ""}>↑</button>
        <button type="button" data-descendre="${i}" aria-label="Descendre ${echapper(f.nom)}" ${i === choisis.length - 1 ? "disabled" : ""}>↓</button>
        <button type="button" class="dlg-retirer" data-retirer="${i}" aria-label="Retirer ${echapper(f.nom)}">×</button></li>`).join("") : `<li class="dlg-vide">Aucun formulaire suivi : cochez-en à gauche.</li>`;
  };
  const tout = () => { dessinerListe(); dessinerChoisis(); };
  tout();
  setTimeout(() => contenu.querySelector("#dlg-f-recherche").focus(), 50);

  contenu.querySelector("#dlg-f-recherche").addEventListener("input", dessinerListe);
  contenu.querySelector("#dlg-f-suivis").addEventListener("change", (e) => { seulementSuivis = e.target.checked; dessinerListe(); });
  contenu.addEventListener("change", (e) => {
    if (e.target.name === "dlg-f-ds") {
      const d = disponibles.find((x) => x.uid === e.target.value);
      choisis = e.target.checked ? [...choisis, { uid: d.uid, nom: d.nom }] : choisis.filter((f) => f.uid !== d.uid);
      tout();
    } else if (e.target.dataset.renommer !== undefined) {
      choisis[Number(e.target.dataset.renommer)].nom = e.target.value;
    }
  });
  // Glisser-déposer pour réordonner.
  let source = null;
  const liste = contenu.querySelector("#dlg-f-choisis");
  liste.addEventListener("dragstart", (e) => { const li = e.target.closest("li[data-index]"); if (!li) return; source = Number(li.dataset.index); li.classList.add("glisse"); e.dataTransfer.effectAllowed = "move"; });
  liste.addEventListener("dragover", (e) => { if (source === null) return; e.preventDefault(); liste.querySelectorAll(".dessus").forEach((x) => x.classList.remove("dessus")); e.target.closest("li[data-index]")?.classList.add("dessus"); });
  liste.addEventListener("drop", (e) => {
    e.preventDefault();
    const cible = e.target.closest("li[data-index]");
    if (source === null || !cible) return;
    const [f] = choisis.splice(source, 1);
    choisis.splice(Number(cible.dataset.index), 0, f);
    source = null;
    dessinerChoisis();
  });
  liste.addEventListener("dragend", () => { source = null; liste.querySelectorAll(".glisse, .dessus").forEach((x) => x.classList.remove("glisse", "dessus")); });
  contenu.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const echanger = (i, j) => { [choisis[i], choisis[j]] = [choisis[j], choisis[i]]; dessinerChoisis(); };
    if (b.dataset.periodicite !== undefined) {
      filtrePeriodicite = b.dataset.periodicite;
      contenu.querySelectorAll("[data-periodicite]").forEach((x) => x.classList.toggle("actif", x === b));
      dessinerListe();
    } else if (b.dataset.monter) echanger(Number(b.dataset.monter), Number(b.dataset.monter) - 1);
    else if (b.dataset.descendre) echanger(Number(b.dataset.descendre), Number(b.dataset.descendre) + 1);
    else if (b.dataset.retirer) { choisis.splice(Number(b.dataset.retirer), 1); tout(); }
    else if (b.dataset.annuler !== undefined) dialogue.close();
    else if (b.id === "dlg-f-enregistrer") {
      if (!choisis.length) { contenu.querySelector("#dlg-f-message").textContent = "Gardez au moins un formulaire."; return; }
      enregistrerFormulaires(nettoyerFormulaires(choisis));
      dialogue.close();
      apresEnregistrement?.();
    } else if (b.id === "dlg-f-defaut") {
      reinitialiserFormulaires();
      dialogue.close();
      apresEnregistrement?.();
    }
  });
}
