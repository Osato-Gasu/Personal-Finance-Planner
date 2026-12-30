export function helpIcon(document: Document, name: string): HTMLButtonElement {
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "help-icon";
  trigger.setAttribute("aria-label", name);
  const glyph = document.createElement("span");
  glyph.textContent = "?";
  glyph.setAttribute("aria-hidden", "true");
  trigger.append(glyph);
  return trigger;
}

export function bindInlineHelp(
  trigger: HTMLButtonElement,
  panel: HTMLElement,
  initiallyOpen = false,
  onToggle?: (open: boolean) => void,
): void {
  panel.classList.add("inline-help");
  trigger.setAttribute("aria-controls", panel.id);
  const setOpen = (open: boolean) => {
    panel.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
  };
  const toggle = (open: boolean) => {
    setOpen(open);
    onToggle?.(open);
  };
  setOpen(initiallyOpen);
  trigger.addEventListener("click", () => toggle(panel.hasAttribute("hidden")));
  trigger.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || panel.hidden) return;
    event.preventDefault();
    toggle(false);
  });
}
