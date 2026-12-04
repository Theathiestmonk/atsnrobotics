import type { Metadata } from "next";
import { Roboto } from "next/font/google";
import { AutonomyLab } from "./AutonomyLab";

const roboto = Roboto({ subsets: ["latin"], weight: ["300", "400", "500", "700"], variable: "--al-font" });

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
