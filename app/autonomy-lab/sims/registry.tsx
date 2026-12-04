/* The list of simulations shown in the Autonomy Lab picker.
   Each one is loaded on demand so the page stays light. */

import dynamic from "next/dynamic";
import type { ComponentType } from "react";

export interface SimEntry {
  id: string;
  num: number;
  title: string;
  short: string;
  topic: string;
  /** Recommended first for live class use. */
  classPick?: boolean;
  Component: ComponentType;
}

const load = (fn: () => Promise<{ default: ComponentType }>) =>
  dynamic(fn, { ssr: false, loading: () => <div className="al-loading">Loading simulation…</div> });

export const SIMS: SimEntry[] = [
  { id: "frame-detective", num: 1, title: "Frame Detective", short: "Coordinates depend on the viewpoint", topic: "Frames", Component: load(() => import("./FrameDetective")) },
  { id: "drift-walker", num: 2, title: "Drift Walker", short: "Odometry errors pile up", topic: "Odometry", Component: load(() => import("./DriftWalker")) },
  { id: "fog-mapper", num: 3, title: "Fog-of-War Mapper", short: "Unknown is not free", topic: "Mapping", Component: load(() => import("./FogMapper")) },
  { id: "map-faceoff", num: 4, title: "Map Face-off", short: "Grid vs point cloud vs HD map", topic: "Mapping", Component: load(() => import("./MapFaceoff")) },
  { id: "trust-dial", num: 5, title: "Trust Dial", short: "Kalman filter: prediction vs GPS", topic: "Localization", classPick: true, Component: load(() => import("./TrustDial")) },
  { id: "lost-robot", num: 6, title: "Lost Robot", short: "Particle filter localization", topic: "Localization", classPick: true, Component: load(() => import("./LostRobot")) },
  { id: "loop-closer", num: 7, title: "Loop Closer", short: "Pose-graph SLAM", topic: "SLAM", Component: load(() => import("./LoopCloser")) },
  { id: "search-race", num: 8, title: "Search Race", short: "Dijkstra vs A*", topic: "Planning", classPick: true, Component: load(() => import("./SearchRace")) },
  { id: "mpc-driver", num: 9, title: "Think-Ahead Driver", short: "Model predictive control", topic: "Planning", Component: load(() => import("./ThinkAheadDriver")) },
  { id: "steering-lab", num: 10, title: "Steering Lab", short: "Pure pursuit, Stanley, PID", topic: "Control", Component: load(() => import("./SteeringLab")) },
  { id: "crossing", num: 11, title: "Crossing Challenge", short: "Planning around pedestrians", topic: "Safety", classPick: true, Component: load(() => import("./CrossingChallenge")) },
];
