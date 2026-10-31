import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

export function useTheme() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  const set = (d: boolean) => {
    document.documentElement.classList.toggle("dark", d);
    localStorage.setItem("michael-ai-theme", d ? "dark" : "light");
    setDark(d);
  };
  return { dark, set };
}

export function ThemeToggle() {
  const { dark, set } = useTheme();
  return (
    <button aria-label={dark ? "מצב בהיר" : "מצב כהה"} onClick={() => set(!dark)} className="grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-accent">
      {dark ? <Sun className="size-5" /> : <Moon className="size-5" />}
    </button>
  );
}
