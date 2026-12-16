import type { Metadata } from "next";
import localFont from "next/font/local";
import { AutonomyLab } from "./AutonomyLab";

// Self-hosted so builds never depend on fetching from Google Fonts
const roboto = localFont({
  src: "../fonts/Roboto-Variable.woff2",
  weight: "100 900",
  variable: "--al-font",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Autonomy Lab: Robotics Simulations for Students",
  description:
    "Interactive simulations that teach how autonomous robots work: coordinate frames, odometry, occupancy mapping, Kalman and particle filters, SLAM, A*, MPC, steering control and pedestrian safety.",
};

export default function AutonomyLabPage() {
  return (
    <div className={roboto.variable}>
      <AutonomyLab />
    </div>
  );
}
