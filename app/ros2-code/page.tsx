import type { Metadata } from "next";
import { ROS2Code } from "./ROS2Code";

export const metadata: Metadata = {
  title: "ROS2 Code Simulator | ATSN Robotics",
  description:
    "Interactive ROS2 Python code simulator — write, run and visualize publisher-subscriber programs in your browser.",
};

export default function ROS2CodePage() {
  return <ROS2Code />;
}
