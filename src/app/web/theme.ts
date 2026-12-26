const themes = [
  ["slate", "スレート × エメラルド"],
  ["navy", "ネイビー × ブルー"],
  ["mono", "モノトーン × アンバー"],
  ["forest", "深緑"],
] as const;

type Theme = (typeof themes)[number][0];
const key = "pfp-device-theme";

function readTheme(): Theme {
  try {
    const value = localStorage.getItem(key);
    return themes.find(([id]) => id === value)?.[0] ?? "slate";
  } catch {
    return "slate";
  }
}

export function applyDeviceTheme() {
  document.body.dataset.theme = readTheme();
}

export function showDeviceThemes(parent: HTMLElement) {
  const section = document.createElement("section");
  section.className = "device-theme-card";
  const heading = document.createElement("h2");
  heading.textContent = "配色テーマ";
  const options = document.createElement("div");
  options.className = "device-theme-options";
  section.append(heading, options);
  parent.append(section);

  const buttons = themes.map(([id, name]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.theme = id;
    button.textContent = name;
    button.addEventListener("click", () => {
      try {
        localStorage.setItem(key, id);
        applyDeviceTheme();
      } catch {
        document.body.dataset.theme = "slate";
      }
      showSelection();
    });
    options.append(button);
    return button;
  });
  function showSelection() {
    for (const button of buttons)
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.theme === document.body.dataset.theme),
      );
  }
  showSelection();
}
