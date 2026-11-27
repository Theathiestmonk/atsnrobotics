import type { Metadata } from "next";
import { ROS2Simulator } from "./ROS2Simulator";

export const metadata: Metadata = {
  title: "ROS2 Node Graph Simulator | ATSN Robotics",
  description:
    "Interactive drag-and-drop simulator for learning ROS2 publisher-subscriber architecture with ESP32 and Jetson Nano.",
};

export default function ROS2SimulatorPage() {
  return <ROS2Simulator />;
}
