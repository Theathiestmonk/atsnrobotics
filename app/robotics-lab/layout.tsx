import localFont from "next/font/local";
import "./robotics-lab.css";
import { ThemeRoot } from "./components/Theme";

// Self-hosted so builds never depend on fetching from Google Fonts
const roboto = localFont({
  src: "../fonts/Roboto-Variable.woff2",
  weight: "100 900",
  variable: "--rl-font",
  display: "swap",
});
const robotoMono = localFont({
  src: "../fonts/RobotoMono-Variable.woff2",
  weight: "100 700",
  variable: "--rl-mono",
  display: "swap",
});

export default function RoboticsLabLayout({ children }: { children: React.ReactNode }) {
  return <ThemeRoot className={`rl ${roboto.variable} ${robotoMono.variable}`}>{children}</ThemeRoot>;
}
