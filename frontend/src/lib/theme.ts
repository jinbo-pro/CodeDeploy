export type ThemeMode = "light" | "dark";

const THEME_KEY = "codedeploy.theme";

export function getInitialTheme(): ThemeMode {
  const stored = localStorage.getItem(THEME_KEY);
  if (stored === "dark" || stored === "light") return stored;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(theme: ThemeMode): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
}

export function persistTheme(theme: ThemeMode): void {
  localStorage.setItem(THEME_KEY, theme);
}

/**
 * 切换主题，浏览器支持时使用 View Transitions 做从点击位置扩散的圆形动画
 * （参考 Element Plus 文档的主题切换效果）。
 */
export function toggleTheme(next: ThemeMode, origin: { x: number; y: number }): void {
  const commit = () => {
    applyTheme(next);
    persistTheme(next);
  };

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (typeof document.startViewTransition !== "function" || reduceMotion) {
    commit();
    return;
  }

  const transition = document.startViewTransition(commit);
  transition.ready
    .then(() => {
      const radius = Math.hypot(
        Math.max(origin.x, window.innerWidth - origin.x),
        Math.max(origin.y, window.innerHeight - origin.y),
      );
      document.documentElement.animate(
        {
          clipPath: [`circle(0px at ${origin.x}px ${origin.y}px)`, `circle(${radius}px at ${origin.x}px ${origin.y}px)`],
        },
        {
          duration: 450,
          easing: "ease-in-out",
          pseudoElement: "::view-transition-new(root)",
        },
      );
    })
    .catch(() => {
      // 动画失败不影响主题切换结果。
    });
}
