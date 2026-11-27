"use client";

import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
  type PointerEvent as RPointerEvent,
} from "react";
import "./ros2-simulator.css";

/* ================================================================
   Types
   ================================================================ */

interface PortDef {
  id: string;
  topic: string;
  msgType: string;
}

interface NodeDef {
  id: string;
  label: string;
  category: "sensor" | "actuator" | "processing" | "bridge";
  processor: "esp32" | "jetson";
  description: string;
  tip: string;
  outputs: PortDef[];
  inputs: PortDef[];
}

interface CanvasNode {
  id: string;
  defId: string;
  x: number;
  y: number;
}

interface Wire {
  id: string;
  fromNode: string;
  fromPort: string;
  toNode: string;
  toPort: string;
}

type DragState =
  | null
  | { type: "palette"; defId: string; ghostX: number; ghostY: number }
  | { type: "moveNode"; nodeId: string; offX: number; offY: number }
  | {
      type: "port";
      nodeId: string;
      portId: string;
      dir: "in" | "out";
      startX: number;
      startY: number;
      curX: number;
      curY: number;
    };

type LogLevel = "info" | "ok" | "warn" | "err" | "data";

/* ================================================================
   Constants
   ================================================================ */

const NODE_W = 240;
const HEADER_H = 36;
const PORT_ROW = 28;
const PAD_BOT = 10;
const SNAP = 20;

function snap(v: number) {
  return Math.round(v / SNAP) * SNAP;
}

/* ================================================================
   Node Definitions
   ================================================================ */

const DEFS: NodeDef[] = [
  {
    id: "depth_camera",
    label: "Depth Camera",
    category: "sensor",
    processor: "jetson",
    description:
      "Intel RealSense depth camera connected to Jetson Nano via USB. Publishes RGB images and 3D point cloud data for obstacle detection and mapping.",
    tip: "Connect /camera/depth/points to Nav2 for 3D obstacle avoidance.",
    outputs: [
      { id: "image", topic: "/camera/depth/image_raw", msgType: "sensor_msgs/Image" },
      { id: "points", topic: "/camera/depth/points", msgType: "sensor_msgs/PointCloud2" },
    ],
    inputs: [],
  },
  {
    id: "lidar",
    label: "LiDAR",
    category: "sensor",
    processor: "jetson",
    description:
      "2D LiDAR scanner (RPLidar A1) connected to Jetson Nano via USB. Publishes 360-degree laser scan data at 10 Hz for SLAM and navigation.",
    tip: "Connect /scan to both SLAM Toolbox (for mapping) and Nav2 (for obstacle avoidance).",
    outputs: [
      { id: "scan", topic: "/scan", msgType: "sensor_msgs/LaserScan" },
    ],
    inputs: [],
  },
  {
    id: "imu",
    label: "IMU Sensor",
    category: "sensor",
    processor: "esp32",
    description:
      "MPU6050 6-axis IMU connected to ESP32 via I2C. Publishes orientation, angular velocity, and linear acceleration. Bridged to Jetson via micro-ROS agent.",
    tip: "IMU data helps SLAM correct odometry drift. Connect through the micro-ROS Agent.",
    outputs: [
      { id: "imu_data", topic: "/imu/data", msgType: "sensor_msgs/Imu" },
    ],
    inputs: [],
  },
  {
    id: "ultrasonic",
    label: "Ultrasonic Sensor",
    category: "sensor",
    processor: "esp32",
    description:
      "HC-SR04 ultrasonic distance sensor on ESP32 GPIO. Publishes range measurements for close-range obstacle detection as a safety layer.",
    tip: "Use as an emergency stop trigger when obstacles are closer than 20cm.",
    outputs: [
      { id: "range", topic: "/ultrasonic/range", msgType: "sensor_msgs/Range" },
    ],
    inputs: [],
  },
  {
    id: "diff_drive",
    label: "Diff Drive Motors",
    category: "actuator",
    processor: "esp32",
    description:
      "Two DC motors with encoders in differential drive configuration. ESP32 reads encoders and drives the L298N H-bridge. Subscribes to velocity commands and publishes wheel odometry.",
    tip: "This node needs /cmd_vel from Nav2 (via micro-ROS Agent) to move the robot.",
    outputs: [
      { id: "odom", topic: "/odom", msgType: "nav_msgs/Odometry" },
    ],
    inputs: [
      { id: "cmd_vel", topic: "/cmd_vel", msgType: "geometry_msgs/Twist" },
    ],
  },
  {
    id: "micro_ros_agent",
    label: "micro-ROS Agent",
    category: "bridge",
    processor: "jetson",
    description:
      "Runs on Jetson Nano and bridges micro-ROS topics from ESP32 over USB serial (/dev/ttyUSB0) into the ROS2 graph. Forwards ESP32 sensor data to Jetson nodes and Jetson commands back to ESP32.",
    tip: "This is the serial bridge between ESP32 and Jetson. ESP32 topics pass through here to reach ROS2 nodes on the Jetson.",
    outputs: [
      { id: "odom_out", topic: "/odom", msgType: "nav_msgs/Odometry" },
      { id: "imu_out", topic: "/imu/data", msgType: "sensor_msgs/Imu" },
      { id: "range_out", topic: "/ultrasonic/range", msgType: "sensor_msgs/Range" },
      { id: "cmd_vel_out", topic: "/cmd_vel", msgType: "geometry_msgs/Twist" },
    ],
    inputs: [
      { id: "odom_in", topic: "/odom", msgType: "nav_msgs/Odometry" },
      { id: "imu_in", topic: "/imu/data", msgType: "sensor_msgs/Imu" },
      { id: "range_in", topic: "/ultrasonic/range", msgType: "sensor_msgs/Range" },
      { id: "cmd_vel_in", topic: "/cmd_vel", msgType: "geometry_msgs/Twist" },
    ],
  },
  {
    id: "slam",
    label: "SLAM Toolbox",
    category: "processing",
    processor: "jetson",
    description:
      "ROS2 SLAM Toolbox for simultaneous localization and mapping. Uses laser scan and odometry to build an occupancy grid map and publish coordinate transforms.",
    tip: "SLAM needs /scan from LiDAR and /odom from the motors (via micro-ROS Agent). It outputs /map for Nav2.",
    outputs: [
      { id: "map", topic: "/map", msgType: "nav_msgs/OccupancyGrid" },
      { id: "tf", topic: "/tf", msgType: "tf2_msgs/TFMessage" },
    ],
    inputs: [
      { id: "scan", topic: "/scan", msgType: "sensor_msgs/LaserScan" },
      { id: "odom", topic: "/odom", msgType: "nav_msgs/Odometry" },
    ],
  },
  {
    id: "nav2",
    label: "Nav2 Stack",
    category: "processing",
    processor: "jetson",
    description:
      "ROS2 Navigation2 stack. Plans paths on the map and sends velocity commands to navigate the robot autonomously while avoiding obstacles.",
    tip: "Nav2 needs /scan, /odom (via micro-ROS Agent), and /map from SLAM. It outputs /cmd_vel to drive the robot.",
    outputs: [
      { id: "cmd_vel", topic: "/cmd_vel", msgType: "geometry_msgs/Twist" },
    ],
    inputs: [
      { id: "scan", topic: "/scan", msgType: "sensor_msgs/LaserScan" },
      { id: "odom", topic: "/odom", msgType: "nav_msgs/Odometry" },
      { id: "map", topic: "/map", msgType: "nav_msgs/OccupancyGrid" },
    ],
  },
  {
    id: "robot_state_pub",
    label: "Robot State Publisher",
    category: "processing",
    processor: "jetson",
    description:
      "Publishes the robot URDF model and static transforms so all nodes know the physical layout of sensors and actuators relative to the robot base.",
    tip: "Place this node to provide /tf_static. Nav2 and SLAM use it to relate sensor frames to the robot body.",
    outputs: [
      { id: "tf_static", topic: "/tf_static", msgType: "tf2_msgs/TFMessage" },
      { id: "desc", topic: "/robot_description", msgType: "std_msgs/String" },
    ],
    inputs: [],
  },
  {
    id: "safety_node",
    label: "Safety Node",
    category: "processing",
    processor: "jetson",
    description:
      "Emergency stop safety layer. Monitors ultrasonic range and LiDAR scan data. Publishes zero-velocity /cmd_vel_safe when obstacles are too close, overriding Nav2 commands.",
    tip: "Connect /ultrasonic/range from micro-ROS Agent and /scan from LiDAR. Outputs safe velocity on /cmd_vel_safe.",
    outputs: [
      { id: "cmd_vel_safe", topic: "/cmd_vel_safe", msgType: "geometry_msgs/Twist" },
    ],
    inputs: [
      { id: "range", topic: "/ultrasonic/range", msgType: "sensor_msgs/Range" },
      { id: "scan", topic: "/scan", msgType: "sensor_msgs/LaserScan" },
      { id: "cmd_vel_in", topic: "/cmd_vel", msgType: "geometry_msgs/Twist" },
    ],
  },
  {
    id: "ekf_localization",
    label: "EKF Localization",
    category: "processing",
    processor: "jetson",
    description:
      "Extended Kalman Filter node (robot_localization package). Fuses wheel odometry, IMU data, and transforms to produce a smooth, drift-corrected /odometry/filtered output.",
    tip: "Feed it /odom from micro-ROS Agent, /imu/data, and /tf from SLAM. Outputs filtered odometry for Nav2.",
    outputs: [
      { id: "odom_filtered", topic: "/odometry/filtered", msgType: "nav_msgs/Odometry" },
    ],
    inputs: [
      { id: "odom", topic: "/odom", msgType: "nav_msgs/Odometry" },
      { id: "imu", topic: "/imu/data", msgType: "sensor_msgs/Imu" },
      { id: "tf", topic: "/tf", msgType: "tf2_msgs/TFMessage" },
    ],
  },
  {
    id: "object_detection",
    label: "Object Detection",
    category: "processing",
    processor: "jetson",
    description:
      "Runs a DNN object detection model (YOLO/SSD) on Jetson Nano GPU. Takes depth camera image and point cloud, publishes detected object bounding boxes and 3D positions.",
    tip: "Connect /camera/depth/image_raw and /camera/depth/points from the Depth Camera.",
    outputs: [
      { id: "detections", topic: "/detections", msgType: "vision_msgs/Detection2DArray" },
    ],
    inputs: [
      { id: "image", topic: "/camera/depth/image_raw", msgType: "sensor_msgs/Image" },
      { id: "points", topic: "/camera/depth/points", msgType: "sensor_msgs/PointCloud2" },
    ],
  },
  {
    id: "servo",
    label: "Servo Controller",
    category: "actuator",
    processor: "esp32",
    description:
      "Controls pan/tilt servos for the depth camera mount. ESP32 drives servos via PWM based on detection data relayed through micro-ROS.",
    tip: "Connect /detections through micro-ROS Agent to track detected objects with the camera.",
    outputs: [],
    inputs: [
      { id: "detections_in", topic: "/detections", msgType: "vision_msgs/Detection2DArray" },
    ],
  },
  {
    id: "rviz",
    label: "RViz2 Visualizer",
    category: "processing",
    processor: "jetson",
    description:
      "RViz2 visualization tool. Subscribes to map, transforms, robot model, scan and odometry to display the robot's state in a 3D viewer. Used for debugging and monitoring.",
    tip: "Connect all visualization topics: /map, /tf, /tf_static, /scan, /robot_description, and /odometry/filtered.",
    outputs: [],
    inputs: [
      { id: "map", topic: "/map", msgType: "nav_msgs/OccupancyGrid" },
      { id: "tf", topic: "/tf", msgType: "tf2_msgs/TFMessage" },
      { id: "tf_static", topic: "/tf_static", msgType: "tf2_msgs/TFMessage" },
      { id: "scan", topic: "/scan", msgType: "sensor_msgs/LaserScan" },
      { id: "desc", topic: "/robot_description", msgType: "std_msgs/String" },
      { id: "odom_filtered", topic: "/odometry/filtered", msgType: "nav_msgs/Odometry" },
    ],
  },
];

const CATEGORIES: { key: NodeDef["category"]; label: string }[] = [
  { key: "sensor", label: "Sensors" },
  { key: "actuator", label: "Actuators" },
  { key: "processing", label: "Processing" },
  { key: "bridge", label: "Communication" },
];

/* ================================================================
   Helpers
   ================================================================ */

function defById(defId: string): NodeDef {
  return DEFS.find((d) => d.id === defId)!;
}

function nodeHeight(def: NodeDef): number {
  const rows = Math.max(def.inputs.length, def.outputs.length, 1);
  return HEADER_H + rows * PORT_ROW + PAD_BOT;
}

function portCenterY(index: number): number {
  return HEADER_H + index * PORT_ROW + PORT_ROW / 2;
}

function portCanvasPos(
  node: CanvasNode,
  portId: string,
  dir: "in" | "out",
): { x: number; y: number } {
  const def = defById(node.defId);
  const list = dir === "in" ? def.inputs : def.outputs;
  const idx = list.findIndex((p) => p.id === portId);
  return {
    x: node.x + (dir === "out" ? NODE_W : 0),
    y: node.y + portCenterY(idx),
  };
}

function curvePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.abs(x2 - x1);
  const cp = Math.max(dx * 0.4, 60);
  return `M ${x1} ${y1} C ${x1 + cp} ${y1}, ${x2 - cp} ${y2}, ${x2} ${y2}`;
}

let _nextId = 1;
function uid(): string {
  return "n" + _nextId++;
}

/* ================================================================
   Component
   ================================================================ */

export function ROS2Simulator() {
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [wires, setWires] = useState<Wire[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedKind, setSelectedKind] = useState<"node" | "wire" | null>(null);
  const [drag, setDrag] = useState<DragState>(null);
  const [simRunning, setSimRunning] = useState(false);
  const [logs, setLogs] = useState<{ text: string; level: LogLevel }[]>([]);

  const [cmdInput, setCmdInput] = useState("");
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [cmdHistIdx, setCmdHistIdx] = useState(-1);
  const echoRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [echoTopic, setEchoTopic] = useState<string | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const consoleEndRef = useRef<HTMLDivElement>(null);
  const cmdInputRef = useRef<HTMLInputElement>(null);

  /* ── Log helper ── */
  const log = useCallback((text: string, level: LogLevel = "info") => {
    setLogs((prev) => [...prev.slice(-200), { text, level }]);
  }, []);

  useEffect(() => {
    consoleEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  /* ── Client-to-canvas coordinate conversion ── */
  const clientToCanvas = useCallback(
    (cx: number, cy: number): { x: number; y: number } => {
      const el = canvasRef.current;
      if (!el) return { x: 0, y: 0 };
      const r = el.getBoundingClientRect();
      return { x: cx - r.left + el.scrollLeft, y: cy - r.top + el.scrollTop };
    },
    [],
  );

  /* ── Port compatibility checks ── */
  const findPortDef = useCallback(
    (nodeId: string, portId: string, dir: "in" | "out") => {
      const cn = nodes.find((n) => n.id === nodeId);
      if (!cn) return null;
      const def = defById(cn.defId);
      const list = dir === "in" ? def.inputs : def.outputs;
      return list.find((p) => p.id === portId) ?? null;
    },
    [nodes],
  );

  const validTargets = useMemo(() => {
    if (!drag || drag.type !== "port") return new Set<string>();
    const srcPort = findPortDef(drag.nodeId, drag.portId, drag.dir);
    if (!srcPort) return new Set<string>();
    const targetDir = drag.dir === "out" ? "in" : "out";
    const keys = new Set<string>();
    for (const n of nodes) {
      if (n.id === drag.nodeId) continue;
      const def = defById(n.defId);
      const list = targetDir === "in" ? def.inputs : def.outputs;
      for (const p of list) {
        if (p.topic === srcPort.topic && p.msgType === srcPort.msgType) {
          const already = wires.some((w) => {
            if (drag.dir === "out")
              return (
                w.fromNode === drag.nodeId &&
                w.fromPort === drag.portId &&
                w.toNode === n.id &&
                w.toPort === p.id
              );
            return (
              w.toNode === drag.nodeId &&
              w.toPort === drag.portId &&
              w.fromNode === n.id &&
              w.fromPort === p.id
            );
          });
          if (!already) keys.add(`${n.id}:${p.id}`);
        }
      }
    }
    return keys;
  }, [drag, nodes, wires, findPortDef]);

  const connectedPorts = useMemo(() => {
    const s = new Set<string>();
    for (const w of wires) {
      s.add(`${w.fromNode}:${w.fromPort}`);
      s.add(`${w.toNode}:${w.toPort}`);
    }
    return s;
  }, [wires]);

  /* ── Drag document listeners ── */
  useEffect(() => {
    if (!drag) return;

    const onMove = (e: globalThis.PointerEvent) => {
      if (drag.type === "palette") {
        setDrag({ ...drag, ghostX: e.clientX, ghostY: e.clientY });
      } else if (drag.type === "moveNode") {
        const c = clientToCanvas(e.clientX, e.clientY);
        setNodes((prev) =>
          prev.map((n) =>
            n.id === drag.nodeId
              ? { ...n, x: snap(c.x - drag.offX), y: snap(c.y - drag.offY) }
              : n,
          ),
        );
      } else if (drag.type === "port") {
        const c = clientToCanvas(e.clientX, e.clientY);
        setDrag({ ...drag, curX: c.x, curY: c.y });
      }
    };

    const onUp = (e: globalThis.PointerEvent) => {
      if (drag.type === "palette") {
        const canvas = canvasRef.current;
        if (canvas) {
          const r = canvas.getBoundingClientRect();
          if (
            e.clientX >= r.left &&
            e.clientX <= r.right &&
            e.clientY >= r.top &&
            e.clientY <= r.bottom
          ) {
            const c = clientToCanvas(e.clientX, e.clientY);
            const id = uid();
            setNodes((prev) => [
              ...prev,
              {
                id,
                defId: drag.defId,
                x: snap(c.x - NODE_W / 2),
                y: snap(c.y - 20),
              },
            ]);
            setSelectedId(id);
            setSelectedKind("node");
            log(`Node added: ${defById(drag.defId).label}`, "ok");
          }
        }
      } else if (drag.type === "port") {
        const c = clientToCanvas(e.clientX, e.clientY);
        let matched = false;
        const targetDir = drag.dir === "out" ? "in" : "out";
        for (const n of nodes) {
          if (n.id === drag.nodeId) continue;
          const def = defById(n.defId);
          const list = targetDir === "in" ? def.inputs : def.outputs;
          for (let i = 0; i < list.length; i++) {
            const p = list[i];
            const pos = portCanvasPos(n, p.id, targetDir);
            const dx = c.x - pos.x;
            const dy = c.y - pos.y;
            if (dx * dx + dy * dy < 20 * 20) {
              if (validTargets.has(`${n.id}:${p.id}`)) {
                const wire: Wire = {
                  id: uid(),
                  fromNode: drag.dir === "out" ? drag.nodeId : n.id,
                  fromPort: drag.dir === "out" ? drag.portId : p.id,
                  toNode: drag.dir === "out" ? n.id : drag.nodeId,
                  toPort: drag.dir === "out" ? p.id : drag.portId,
                };
                setWires((prev) => [...prev, wire]);
                const srcPort = findPortDef(drag.nodeId, drag.portId, drag.dir);
                log(
                  `Connected ${srcPort?.topic} (${defById(nodes.find((nn) => nn.id === drag.nodeId)!.defId).label} → ${def.label})`,
                  "ok",
                );
                matched = true;
                break;
              }
            }
          }
          if (matched) break;
        }
      }
      setDrag(null);
    };

    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
    };
  }, [drag, nodes, wires, validTargets, findPortDef, clientToCanvas, log]);

  /* ── Keyboard shortcuts ── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "c" && e.ctrlKey && echoTopic) {
        e.preventDefault();
        if (echoRef.current) {
          clearInterval(echoRef.current);
          echoRef.current = null;
        }
        setEchoTopic(null);
        log("^C", "err");
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement
        )
          return;
        if (!selectedId) return;
        if (selectedKind === "node") {
          setNodes((prev) => prev.filter((n) => n.id !== selectedId));
          setWires((prev) =>
            prev.filter(
              (w) => w.fromNode !== selectedId && w.toNode !== selectedId,
            ),
          );
          log("Node deleted", "warn");
        } else if (selectedKind === "wire") {
          setWires((prev) => prev.filter((w) => w.id !== selectedId));
          log("Connection deleted", "warn");
        }
        setSelectedId(null);
        setSelectedKind(null);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selectedId, selectedKind, log, echoTopic]);

  /* ── Palette drag start ── */
  const onPaletteDown = useCallback(
    (defId: string, e: RPointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDrag({
        type: "palette",
        defId,
        ghostX: e.clientX,
        ghostY: e.clientY,
      });
    },
    [],
  );

  /* ── Node drag start ── */
  const onNodeHeadDown = useCallback(
    (nodeId: string, e: RPointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      const c = clientToCanvas(e.clientX, e.clientY);
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) return;
      setDrag({
        type: "moveNode",
        nodeId,
        offX: c.x - node.x,
        offY: c.y - node.y,
      });
      setSelectedId(nodeId);
      setSelectedKind("node");
    },
    [nodes, clientToCanvas],
  );

  /* ── Port drag start ── */
  const onPortDown = useCallback(
    (
      nodeId: string,
      portId: string,
      dir: "in" | "out",
      e: RPointerEvent<HTMLDivElement>,
    ) => {
      e.stopPropagation();
      e.preventDefault();
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const pos = portCanvasPos(node, portId, dir);
      setDrag({
        type: "port",
        nodeId,
        portId,
        dir,
        startX: pos.x,
        startY: pos.y,
        curX: pos.x,
        curY: pos.y,
      });
    },
    [nodes],
  );

  /* ── Canvas click (deselect) ── */
  const onCanvasClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains("ros2sim__canvasInner")) {
        setSelectedId(null);
        setSelectedKind(null);
      }
    },
    [],
  );

  /* ── Validation ── */
  const validate = useCallback(() => {
    let issues = 0;
    for (const n of nodes) {
      const def = defById(n.defId);
      for (const inp of def.inputs) {
        const connected = wires.some(
          (w) => w.toNode === n.id && w.toPort === inp.id,
        );
        if (!connected) {
          log(
            `[WARN] ${def.label}: input ${inp.topic} is not connected`,
            "warn",
          );
          issues++;
        }
      }
    }
    if (nodes.length === 0) {
      log("[WARN] No nodes on canvas. Drag nodes from the palette.", "warn");
      issues++;
    }
    if (issues === 0) {
      log("[OK] Graph validation passed — all inputs connected!", "ok");
    } else {
      log(`[WARN] ${issues} unconnected input(s) found`, "warn");
    }
  }, [nodes, wires, log]);

  /* ── Simulation ── */
  const simRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopSim = useCallback(() => {
    if (simRef.current) clearInterval(simRef.current);
    simRef.current = null;
    setSimRunning(false);
    log("[STOP] Simulation stopped", "info");
  }, [log]);

  const startSim = useCallback(() => {
    validate();
    setSimRunning(true);
    log("[RUN] Simulation started — data flowing...", "ok");

    const topicsInUse = new Set<string>();
    for (const w of wires) {
      const src = nodes.find((n) => n.id === w.fromNode);
      if (!src) continue;
      const def = defById(src.defId);
      const port = def.outputs.find((p) => p.id === w.fromPort);
      if (port) topicsInUse.add(port.topic);
    }

    const samples: Record<string, () => string> = {
      "/scan": () =>
        `  ranges: [${Array.from({ length: 5 }, () => (Math.random() * 3 + 0.2).toFixed(2)).join(", ")}, ...]`,
      "/odom": () =>
        `  pose.position: {x: ${(Math.random() * 2).toFixed(2)}, y: ${(Math.random() * 2).toFixed(2)}}`,
      "/cmd_vel": () =>
        `  linear.x: ${(Math.random() * 0.5).toFixed(2)}, angular.z: ${(Math.random() * 0.3 - 0.15).toFixed(2)}`,
      "/imu/data": () =>
        `  orientation.z: ${(Math.random() * 3.14).toFixed(3)}, angular_vel.z: ${(Math.random() * 0.2).toFixed(3)}`,
      "/ultrasonic/range": () =>
        `  range: ${(Math.random() * 2 + 0.1).toFixed(2)} m`,
      "/map": () =>
        `  info.resolution: 0.05, width: 384, height: 384`,
      "/tf": () =>
        `  frame_id: odom → child: base_link`,
      "/camera/depth/image_raw": () =>
        `  encoding: 16UC1, width: 640, height: 480`,
      "/camera/depth/points": () =>
        `  width: 640, height: 480, point_step: 16`,
      "/tf_static": () =>
        `  frame_id: base_link → child: laser_frame`,
      "/robot_description": () =>
        `  <robot name="atsn_bot">...</robot>`,
    };

    const topics = [...topicsInUse];
    let idx = 0;
    simRef.current = setInterval(() => {
      if (topics.length === 0) return;
      const t = topics[idx % topics.length];
      const gen = samples[t];
      log(`[${t}]`, "info");
      if (gen) log(gen(), "data");
      idx++;
    }, 1200);
  }, [nodes, wires, validate, log]);

  useEffect(() => {
    return () => {
      if (simRef.current) clearInterval(simRef.current);
      if (echoRef.current) clearInterval(echoRef.current);
    };
  }, []);

  const toggleSim = useCallback(() => {
    if (simRunning) stopSim();
    else startSim();
  }, [simRunning, startSim, stopSim]);

  /* ── Stop echo ── */
  const stopEcho = useCallback(() => {
    if (echoRef.current) {
      clearInterval(echoRef.current);
      echoRef.current = null;
    }
    setEchoTopic(null);
  }, []);

  /* ── Reset ── */
  const reset = useCallback(() => {
    stopSim();
    stopEcho();
    setNodes([]);
    setWires([]);
    setSelectedId(null);
    setSelectedKind(null);
    setLogs([]);
    log("[RESET] Canvas cleared", "info");
  }, [stopSim, stopEcho, log]);

  /* ── ROS2 CLI command handler ── */
  const samples: Record<string, () => string> = useMemo(() => ({
    "/scan": () =>
      `  ranges: [${Array.from({ length: 5 }, () => (Math.random() * 3 + 0.2).toFixed(2)).join(", ")}, ...]`,
    "/odom": () =>
      `  pose.position: {x: ${(Math.random() * 2).toFixed(2)}, y: ${(Math.random() * 2).toFixed(2)}}`,
    "/cmd_vel": () =>
      `  linear.x: ${(Math.random() * 0.5).toFixed(2)}, angular.z: ${(Math.random() * 0.3 - 0.15).toFixed(2)}`,
    "/imu/data": () =>
      `  orientation.z: ${(Math.random() * 3.14).toFixed(3)}, angular_vel.z: ${(Math.random() * 0.2).toFixed(3)}`,
    "/ultrasonic/range": () =>
      `  range: ${(Math.random() * 2 + 0.1).toFixed(2)} m`,
    "/map": () =>
      `  info.resolution: 0.05, width: 384, height: 384`,
    "/tf": () =>
      `  frame_id: odom → child: base_link`,
    "/camera/depth/image_raw": () =>
      `  encoding: 16UC1, width: 640, height: 480`,
    "/camera/depth/points": () =>
      `  width: 640, height: 480, point_step: 16`,
    "/tf_static": () =>
      `  frame_id: base_link → child: laser_frame`,
    "/robot_description": () =>
      `  <robot name="atsn_bot">...</robot>`,
    "/cmd_vel_safe": () =>
      `  linear.x: ${(Math.random() * 0.3).toFixed(2)}, angular.z: ${(Math.random() * 0.2 - 0.1).toFixed(2)}`,
    "/odometry/filtered": () =>
      `  pose.position: {x: ${(Math.random() * 2).toFixed(3)}, y: ${(Math.random() * 2).toFixed(3)}}, covariance: [0.01, ...]`,
    "/detections": () =>
      `  detections: [{label: "person", score: ${(0.7 + Math.random() * 0.3).toFixed(2)}, bbox: [${Math.floor(Math.random() * 400)}, ${Math.floor(Math.random() * 300)}, 80, 120]}]`,
  }), []);

  const handleCmd = useCallback((cmd: string) => {
    const parts = cmd.trim().split(/\s+/);
    if (parts[0] !== "ros2") {
      if (cmd.trim() === "help") {
        log("$ help", "info");
        log("  ros2 node list          — list active nodes", "data");
        log("  ros2 topic list         — list active topics", "data");
        log("  ros2 topic info <topic> — show publishers/subscribers", "data");
        log("  ros2 topic echo <topic> — stream live messages (Ctrl+C to stop)", "data");
        log("  ros2 node info <node>   — show node details", "data");
        log("  clear                   — clear console", "data");
        return;
      }
      if (cmd.trim() === "clear") {
        setLogs([]);
        return;
      }
      log(`$ ${cmd}`, "info");
      log(`bash: ${parts[0]}: command not found. Type "help" for commands.`, "err");
      return;
    }

    log(`$ ${cmd}`, "info");
    const sub = parts[1];
    const action = parts[2];
    const arg = parts[3];

    const activeTopics = new Map<string, { pubs: string[]; subs: string[] }>();
    for (const n of nodes) {
      const def = defById(n.defId);
      for (const p of def.outputs) {
        if (!activeTopics.has(p.topic)) activeTopics.set(p.topic, { pubs: [], subs: [] });
        activeTopics.get(p.topic)!.pubs.push(def.label);
      }
      for (const p of def.inputs) {
        if (!activeTopics.has(p.topic)) activeTopics.set(p.topic, { pubs: [], subs: [] });
        activeTopics.get(p.topic)!.subs.push(def.label);
      }
    }

    if (sub === "node" && action === "list") {
      if (nodes.length === 0) {
        log("  (no active nodes)", "warn");
        return;
      }
      for (const n of nodes) {
        const def = defById(n.defId);
        log(`  /${def.id}`, "ok");
      }
      return;
    }

    if (sub === "node" && action === "info") {
      if (!arg) { log("  Usage: ros2 node info <node_name>", "warn"); return; }
      const name = arg.startsWith("/") ? arg.slice(1) : arg;
      const found = nodes.filter((n) => defById(n.defId).id === name);
      if (found.length === 0) {
        log(`  Node '/${name}' not found. Try 'ros2 node list'.`, "err");
        return;
      }
      const def = defById(found[0].defId);
      log(`  /${def.id}`, "ok");
      log(`    Label:     ${def.label}`, "data");
      log(`    Processor: ${def.processor === "esp32" ? "ESP32 (micro-ROS)" : "Jetson Nano (ROS2)"}`, "data");
      log(`    Category:  ${def.category}`, "data");
      if (def.outputs.length > 0) {
        log(`    Publishers:`, "data");
        for (const p of def.outputs) log(`      ${p.topic} [${p.msgType}]`, "data");
      }
      if (def.inputs.length > 0) {
        log(`    Subscribers:`, "data");
        for (const p of def.inputs) log(`      ${p.topic} [${p.msgType}]`, "data");
      }
      log(`    ${def.description}`, "data");
      return;
    }

    if (sub === "topic" && action === "list") {
      if (activeTopics.size === 0) {
        log("  (no active topics)", "warn");
        return;
      }
      const sorted = [...activeTopics.keys()].sort();
      for (const t of sorted) {
        const info = activeTopics.get(t)!;
        log(`  ${t}  (${info.pubs.length} pub, ${info.subs.length} sub)`, "ok");
      }
      return;
    }

    if (sub === "topic" && action === "info") {
      if (!arg) { log("  Usage: ros2 topic info <topic>", "warn"); return; }
      const topic = arg.startsWith("/") ? arg : "/" + arg;
      const info = activeTopics.get(topic);
      if (!info) {
        log(`  Topic '${topic}' not found. Try 'ros2 topic list'.`, "err");
        return;
      }
      const allDefs = nodes.map((n) => defById(n.defId));
      const msgType = allDefs.flatMap((d) => [...d.outputs, ...d.inputs]).find((p) => p.topic === topic)?.msgType ?? "?";
      log(`  Topic: ${topic}`, "ok");
      log(`  Type:  ${msgType}`, "data");
      log(`  Publishers (${info.pubs.length}):`, "data");
      for (const p of info.pubs) log(`    - ${p}`, "data");
      log(`  Subscribers (${info.subs.length}):`, "data");
      for (const s of info.subs) log(`    - ${s}`, "data");
      return;
    }

    if (sub === "topic" && action === "echo") {
      if (!arg) { log("  Usage: ros2 topic echo <topic>", "warn"); return; }
      const topic = arg.startsWith("/") ? arg : "/" + arg;
      if (!activeTopics.has(topic)) {
        log(`  Topic '${topic}' not found. Try 'ros2 topic list'.`, "err");
        return;
      }
      if (!simRunning) {
        log("  [WARN] Simulation not running — start it first to see data.", "warn");
      }
      log(`  Echoing ${topic}... (Ctrl+C to stop)`, "ok");
      setEchoTopic(topic);
      const gen = samples[topic];
      echoRef.current = setInterval(() => {
        log(`---`, "data");
        log(`  topic: ${topic}`, "data");
        if (gen) log(gen(), "data");
      }, 800);
      return;
    }

    log(`  Unknown command. Type "help" for available commands.`, "err");
  }, [nodes, simRunning, log, samples, stopEcho]);

  /* ── Selected item data ── */
  const selectedNode = useMemo(() => {
    if (selectedKind !== "node" || !selectedId) return null;
    const cn = nodes.find((n) => n.id === selectedId);
    if (!cn) return null;
    return { canvas: cn, def: defById(cn.defId) };
  }, [selectedId, selectedKind, nodes]);

  const selectedWire = useMemo(() => {
    if (selectedKind !== "wire" || !selectedId) return null;
    const w = wires.find((ww) => ww.id === selectedId);
    if (!w) return null;
    const fromNode = nodes.find((n) => n.id === w.fromNode);
    const toNode = nodes.find((n) => n.id === w.toNode);
    if (!fromNode || !toNode) return null;
    const fromDef = defById(fromNode.defId);
    const toDef = defById(toNode.defId);
    const port = fromDef.outputs.find((p) => p.id === w.fromPort);
    return { wire: w, fromDef, toDef, port };
  }, [selectedId, selectedKind, wires, nodes]);

  /* ── Check if wire crosses processor boundary ── */
  const isBridgeWire = useCallback(
    (w: Wire) => {
      const fn = nodes.find((n) => n.id === w.fromNode);
      const tn = nodes.find((n) => n.id === w.toNode);
      if (!fn || !tn) return false;
      return defById(fn.defId).processor !== defById(tn.defId).processor;
    },
    [nodes],
  );

  /* ================================================================
     Render
     ================================================================ */

  return (
    <div className="ros2sim">
      {/* ── Toolbar ── */}
      <div className="ros2sim__toolbar">
        <div className="ros2sim__toolbarLeft">
          <span className="ros2sim__toolbarTitle">ROS2 Node Graph Simulator</span>
          <span className="ros2sim__toolbarSub">Drag &middot; Connect &middot; Learn</span>
        </div>
        <div className="ros2sim__toolbarActions">
          <button className="ros2sim__btn" onClick={validate}>
            Validate
          </button>
          <button
            className={`ros2sim__btn ${simRunning ? "ros2sim__btn--running" : "ros2sim__btn--primary"}`}
            onClick={toggleSim}
          >
            {simRunning ? "Stop" : "Run"}
          </button>
          <button className="ros2sim__btn ros2sim__btn--danger" onClick={reset}>
            Reset
          </button>
        </div>
      </div>

      <div className="ros2sim__body">
        {/* ── Palette ── */}
        <div className="ros2sim__palette">
          <div className="ros2sim__palTitle">Node Palette</div>
          {CATEGORIES.map((cat) => (
            <div key={cat.key} className="ros2sim__palCat">
              <div className="ros2sim__palCatHead">{cat.label}</div>
              {DEFS.filter((d) => d.category === cat.key).map((d) => (
                <div
                  key={d.id}
                  className={`ros2sim__palItem ros2sim__palItem--${d.category}`}
                  onPointerDown={(e) => onPaletteDown(d.id, e)}
                >
                  <span>{d.label}</span>
                  <span
                    className={`ros2sim__palChip ros2sim__palChip--${d.processor}`}
                  >
                    {d.processor === "esp32" ? "ESP32" : "Jetson"}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>

        {/* ── Canvas ── */}
        <div
          ref={canvasRef}
          className={`ros2sim__canvas${drag?.type === "palette" ? " ros2sim__canvas--dropTarget" : ""}`}
          onClick={onCanvasClick}
        >
          <div className="ros2sim__canvasInner" onClick={onCanvasClick}>
            {nodes.length === 0 && !drag && (
              <div className="ros2sim__canvasEmpty">
                <h3>Drag nodes here to build your ROS2 graph</h3>
                <p>
                  Connect publishers to subscribers by dragging between ports
                </p>
              </div>
            )}

            {/* SVG layer */}
            <svg className="ros2sim__svg">
              {/* Existing wires */}
              {wires.map((w) => {
                const fn = nodes.find((n) => n.id === w.fromNode);
                const tn = nodes.find((n) => n.id === w.toNode);
                if (!fn || !tn) return null;
                const from = portCanvasPos(fn, w.fromPort, "out");
                const to = portCanvasPos(tn, w.toPort, "in");
                const bridge = isBridgeWire(w);
                const path = curvePath(from.x, from.y, to.x, to.y);
                const sel = selectedId === w.id;
                const midX = (from.x + to.x) / 2;
                const midY = (from.y + to.y) / 2 - 10;
                const srcDef = defById(fn.defId);
                const portDef = srcDef.outputs.find(
                  (p) => p.id === w.fromPort,
                );

                return (
                  <g key={w.id}>
                    <path
                      className="ros2sim__wireHit"
                      d={path}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedId(w.id);
                        setSelectedKind("wire");
                      }}
                    />
                    <path
                      className={[
                        "ros2sim__wire",
                        sel && "ros2sim__wire--selected",
                        simRunning && "ros2sim__wire--active",
                        bridge && "ros2sim__wire--bridge",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      d={path}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedId(w.id);
                        setSelectedKind("wire");
                      }}
                    />
                    {portDef && (
                      <text
                        className="ros2sim__wireLabel"
                        x={midX}
                        y={midY}
                        textAnchor="middle"
                      >
                        {portDef.topic}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Temporary wire while connecting */}
              {drag?.type === "port" && (
                <path
                  className="ros2sim__tempWire"
                  d={curvePath(
                    drag.startX,
                    drag.startY,
                    drag.curX,
                    drag.curY,
                  )}
                />
              )}
            </svg>

            {/* Node cards */}
            {nodes.map((n) => {
              const def = defById(n.defId);
              const h = nodeHeight(def);
              const sel = selectedId === n.id;

              return (
                <div
                  key={n.id}
                  className={[
                    "ros2sim__node",
                    `ros2sim__node--${def.category}`,
                    sel && "ros2sim__node--selected",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  style={{ left: n.x, top: n.y, height: h }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedId(n.id);
                    setSelectedKind("node");
                  }}
                >
                  <div
                    className="ros2sim__nodeHead"
                    onPointerDown={(e) => onNodeHeadDown(n.id, e)}
                  >
                    <span className="ros2sim__nodeLabel">{def.label}</span>
                    <span
                      className={`ros2sim__nodeBadge ros2sim__nodeBadge--${def.processor}`}
                    >
                      {def.processor === "esp32" ? "ESP32" : "Jetson"}
                    </span>
                  </div>
                  <div className="ros2sim__nodeBody">
                    {/* Input ports */}
                    {def.inputs.map((p, i) => {
                      const isValid =
                        drag?.type === "port" &&
                        drag.dir === "out" &&
                        validTargets.has(`${n.id}:${p.id}`);
                      const isConn = connectedPorts.has(`${n.id}:${p.id}`);
                      return (
                        <div
                          key={p.id}
                          className="ros2sim__port ros2sim__port--in"
                          style={{ top: i * PORT_ROW }}
                        >
                          <div
                            className={[
                              "ros2sim__portDot",
                              isValid && "ros2sim__portDot--valid",
                              isConn && "ros2sim__portDot--connected",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            onPointerDown={(e) =>
                              onPortDown(n.id, p.id, "in", e)
                            }
                          />
                          <span className="ros2sim__portTopic">
                            {p.topic}
                          </span>
                        </div>
                      );
                    })}
                    {/* Output ports */}
                    {def.outputs.map((p, i) => {
                      const isValid =
                        drag?.type === "port" &&
                        drag.dir === "in" &&
                        validTargets.has(`${n.id}:${p.id}`);
                      const isConn = connectedPorts.has(`${n.id}:${p.id}`);
                      return (
                        <div
                          key={p.id}
                          className="ros2sim__port ros2sim__port--out"
                          style={{ top: i * PORT_ROW }}
                        >
                          <span className="ros2sim__portTopic">
                            {p.topic}
                          </span>
                          <div
                            className={[
                              "ros2sim__portDot",
                              isValid && "ros2sim__portDot--valid",
                              isConn && "ros2sim__portDot--connected",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            onPointerDown={(e) =>
                              onPortDown(n.id, p.id, "out", e)
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* ── Right Panel ── */}
        <div className="ros2sim__panel">
          <div className="ros2sim__props">
            {selectedNode ? (
              <>
                <div className="ros2sim__propsSection">
                  <div className="ros2sim__propsTitle">Node</div>
                  <p className="ros2sim__propsName">{selectedNode.def.label}</p>
                  <div className="ros2sim__propsRow">
                    <span className="ros2sim__propsKey">Processor</span>
                    <span className="ros2sim__propsVal">
                      {selectedNode.def.processor === "esp32"
                        ? "ESP32 (micro-ROS)"
                        : "Jetson Nano (ROS2)"}
                    </span>
                  </div>
                  <div className="ros2sim__propsRow">
                    <span className="ros2sim__propsKey">Category</span>
                    <span className="ros2sim__propsVal">
                      {selectedNode.def.category}
                    </span>
                  </div>
                </div>

                {selectedNode.def.outputs.length > 0 && (
                  <div className="ros2sim__propsSection">
                    <div className="ros2sim__propsTitle">Publishes</div>
                    {selectedNode.def.outputs.map((p) => (
                      <div key={p.id} className="ros2sim__propsTopic">
                        <span className="ros2sim__propsTopicName">
                          {p.topic}
                        </span>
                        <span className="ros2sim__propsTopicType">
                          {p.msgType}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {selectedNode.def.inputs.length > 0 && (
                  <div className="ros2sim__propsSection">
                    <div className="ros2sim__propsTitle">Subscribes</div>
                    {selectedNode.def.inputs.map((p) => (
                      <div key={p.id} className="ros2sim__propsTopic">
                        <span className="ros2sim__propsTopicName">
                          {p.topic}
                        </span>
                        <span className="ros2sim__propsTopicType">
                          {p.msgType}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="ros2sim__propsSection">
                  <div className="ros2sim__propsTitle">Description</div>
                  <p className="ros2sim__propsDesc">
                    {selectedNode.def.description}
                  </p>
                </div>

                <div className="ros2sim__propsTip">
                  {selectedNode.def.tip}
                </div>
              </>
            ) : selectedWire ? (
              <>
                <div className="ros2sim__propsSection">
                  <div className="ros2sim__propsTitle">Topic Connection</div>
                  <p className="ros2sim__propsName">
                    {selectedWire.port?.topic ?? "?"}
                  </p>
                  <div className="ros2sim__propsRow">
                    <span className="ros2sim__propsKey">Message Type</span>
                    <span className="ros2sim__propsVal">
                      {selectedWire.port?.msgType ?? "?"}
                    </span>
                  </div>
                </div>
                <div className="ros2sim__propsSection">
                  <div className="ros2sim__propsTitle">Publisher</div>
                  <div className="ros2sim__propsRow">
                    <span className="ros2sim__propsKey">Node</span>
                    <span className="ros2sim__propsVal">
                      {selectedWire.fromDef.label}
                    </span>
                  </div>
                  <div className="ros2sim__propsRow">
                    <span className="ros2sim__propsKey">Processor</span>
                    <span className="ros2sim__propsVal">
                      {selectedWire.fromDef.processor === "esp32"
                        ? "ESP32"
                        : "Jetson"}
                    </span>
                  </div>
                </div>
                <div className="ros2sim__propsSection">
                  <div className="ros2sim__propsTitle">Subscriber</div>
                  <div className="ros2sim__propsRow">
                    <span className="ros2sim__propsKey">Node</span>
                    <span className="ros2sim__propsVal">
                      {selectedWire.toDef.label}
                    </span>
                  </div>
                  <div className="ros2sim__propsRow">
                    <span className="ros2sim__propsKey">Processor</span>
                    <span className="ros2sim__propsVal">
                      {selectedWire.toDef.processor === "esp32"
                        ? "ESP32"
                        : "Jetson"}
                    </span>
                  </div>
                </div>
                {isBridgeWire(selectedWire.wire) && (
                  <div className="ros2sim__propsTip">
                    This topic crosses the ESP32 ↔ Jetson boundary.
                    In hardware, it passes through the micro-ROS Agent serial
                    bridge over USB (/dev/ttyUSB0 at 115200 baud).
                  </div>
                )}
              </>
            ) : (
              <div className="ros2sim__propsEmpty">
                <h4>Getting Started</h4>
                <ol>
                  <li>Drag nodes from the palette onto the canvas</li>
                  <li>
                    Connect output ports (right side) to matching input ports
                    (left side) by dragging between them
                  </li>
                  <li>
                    Matching ports glow green when you drag — only compatible
                    topics connect
                  </li>
                  <li>Click Validate to check your graph</li>
                  <li>Click Run to simulate data flow</li>
                  <li>Press Delete to remove selected nodes or wires</li>
                </ol>
                <br />
                <div className="ros2sim__propsTip">
                  Build the full autonomous navigation stack: Sensors → micro-ROS
                  Agent → SLAM → Nav2 → Motors
                </div>
              </div>
            )}
          </div>

          {/* ── Console ── */}
          <div
            className="ros2sim__console"
            onClick={() => cmdInputRef.current?.focus()}
          >
            <div className="ros2sim__consoleHead">
              <span>
                ROS2 Terminal
                {echoTopic && (
                  <span className="ros2sim__echoTag">echo: {echoTopic}</span>
                )}
              </span>
              <button
                className="ros2sim__consoleClear"
                onClick={() => setLogs([])}
              >
                Clear
              </button>
            </div>
            <div className="ros2sim__consoleLog">
              {logs.map((l, i) => (
                <div
                  key={i}
                  className={`ros2sim__logLine ros2sim__logLine--${l.level}`}
                >
                  {l.text}
                </div>
              ))}
              <div ref={consoleEndRef} />
              {!echoTopic && (
                <div className="ros2sim__prompt">
                  <span className="ros2sim__promptSymbol">$&nbsp;</span>
                  <input
                    ref={cmdInputRef}
                    className="ros2sim__promptInput"
                    value={cmdInput}
                    onChange={(e) => setCmdInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        const cmd = cmdInput.trim();
                        if (cmd) {
                          setCmdHistory((prev) => [cmd, ...prev.slice(0, 50)]);
                          setCmdHistIdx(-1);
                          handleCmd(cmd);
                        }
                        setCmdInput("");
                      } else if (e.key === "c" && e.ctrlKey) {
                        e.preventDefault();
                        setCmdInput("");
                      } else if (e.key === "l" && e.ctrlKey) {
                        e.preventDefault();
                        setLogs([]);
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        if (cmdHistory.length > 0) {
                          const next = Math.min(cmdHistIdx + 1, cmdHistory.length - 1);
                          setCmdHistIdx(next);
                          setCmdInput(cmdHistory[next]);
                        }
                      } else if (e.key === "ArrowDown") {
                        e.preventDefault();
                        if (cmdHistIdx > 0) {
                          setCmdHistIdx(cmdHistIdx - 1);
                          setCmdInput(cmdHistory[cmdHistIdx - 1]);
                        } else {
                          setCmdHistIdx(-1);
                          setCmdInput("");
                        }
                      }
                    }}
                    placeholder="ros2 topic list"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    autoComplete="off"
                  />
                </div>
              )}
              {echoTopic && (
                <div
                  className="ros2sim__echoStop"
                  onClick={() => {
                    stopEcho();
                    log("^C", "err");
                  }}
                >
                  Press here or Ctrl+C to stop echo
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Palette drag ghost ── */}
      {drag?.type === "palette" && (
        <div
          className="ros2sim__ghost"
          style={{
            left: drag.ghostX - NODE_W / 2,
            top: drag.ghostY - 18,
          }}
        >
          {defById(drag.defId).label}
        </div>
      )}
    </div>
  );
}
