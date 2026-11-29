async function isUnKenny(actor) {
  if (!actor) {
    const errorMessage = game.i18n.localize(
      "unkenny.shared.unkenninessForNull",
    );
    ui.notifications.error(errorMessage);
    return false;
  }
  const alias = await actor.getFlag("unkenny", "alias");
  return !!alias;
}

export { isUnKenny };
