function isUnKenny(actor) {
  if (!actor) {
    const errorMessage = game.i18n.localize(
      "unkenny.shared.unkenninessForNull",
    );
    ui.notifications.error(errorMessage);
    return false;
  }
  return !!actor.getFlag("unkenny", "alias");
}

export { isUnKenny };
