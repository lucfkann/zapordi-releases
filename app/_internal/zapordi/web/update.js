"use strict";
/** Bloc « Mise à jour », commun au téléphone et à la page du PC. */
function describeUpdate(update) {
  const size = bytes => bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1000))}\u00a0Ko` : `${(bytes / 1e6).toFixed(1).replace(".", ",")}\u00a0Mo`;
  const check = { action: "check", label: "Rechercher une mise à jour" };
  switch (update.state) {
    case "off": return { text: "Version de développement : elle ne se met pas à jour." };
    case "checking": return { text: "Recherche en cours…" };
    case "current": return { text: "Zapordi est à jour.", ...check };
    case "available": return {
      text: `La version ${update.next} est disponible : ${update.count > 1 ? `${update.count} fichiers` : "1 fichier"} à télécharger, ${size(update.size)}.`,
      notes: update.notes, action: "install", label: `Installer la version ${update.next}`, main: true };
    case "downloading": return { text: `Téléchargement de la version ${update.next} : ${update.progress} %` };
    case "restarting": return { text: `Installation de la version ${update.next}. Zapordi redémarre…` };
    case "error": return { text: update.error, ...check };
    default: return check;
  }
}

let shownUpdate = "", firstVersion = null;
function renderUpdate(box, update, act) {
  // Une nouvelle version tourne : la page affichée est l'ancienne, on la recharge.
  if (firstVersion && firstVersion !== update.version) return location.reload();
  firstVersion = update.version;
  const text = JSON.stringify(update);
  if (text === shownUpdate) return;
  shownUpdate = text;
  const view = describeUpdate(update), paragraph = (content, className = "") => {
    const p = document.createElement("p");
    p.textContent = content; p.className = className;
    return p;
  };
  const onPc = location.pathname === "/pc";
  const parts = [paragraph(onPc ? `Version ${update.version}` : `Zapordi sur le PC : version ${update.version}`, "version")];
  if (!onPc && /Android.*; wv\)/.test(navigator.userAgent)) {
    const app = navigator.userAgent.match(/ZapordiApp\/([\d.]+)/);
    parts.push(paragraph(app ? `Application du téléphone : version ${app[1]}`
      : "L'application du téléphone a une mise à jour : ferme-la complètement, puis rouvre-la pour la recevoir."));
  }
  if (update.failed) parts.push(paragraph(`La version ${update.failed} n'a pas démarré. La précédente a été remise.`, "failed"));
  if (view.text) parts.push(paragraph(view.text));
  if (view.notes) parts.push(paragraph(view.notes, "notes"));
  if (view.action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = view.label;
    button.className = view.main ? "wide main-action" : "wide";
    button.onclick = () => {
      if (view.action === "install" && !confirm(`Installer la version ${update.next} ? Zapordi sera coupé quelques secondes.`)) return;
      button.disabled = true;
      act(view.action);
    };
    parts.push(button);
  }
  box.replaceChildren(...parts);
}
