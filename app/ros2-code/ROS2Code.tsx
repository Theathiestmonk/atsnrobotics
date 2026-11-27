"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import "./ros2-code.css";

/* ── Syntax highlighting (lightweight, no deps) ── */

const KW = new Set([
  "import","from","class","def","self","return","if","else","elif",
  "for","while","in","not","and","or","True","False","None","super",
  "as","with","try","except","finally","raise","pass","break","continue",
]);

function highlight(code: string): string {
  return code
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/(#.*)/g, '<span class="rc__comment">$1</span>')
    .replace(/(&#39;[^&#]*(?:&#39;)?|'[^']*'|"[^"]*")/g, '<span class="rc__string">$1</span>')
    .replace(
      /\b(f'[^']*'|f"[^"]*")\b/g,
      '<span class="rc__string">$1</span>',
    )
    .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="rc__number">$1</span>')
    .replace(
      /\b([A-Z][A-Za-z0-9_]*)\b/g,
      (m) => `<span class="rc__cls">${m}</span>`,
    )
    .replace(
      /\b([a-z_]\w*)\b/g,
      (m) => (KW.has(m) ? `<span class="rc__kw">${m}</span>` : m),
    );
}

/* ── Default code templates ── */

const DEFAULT_PUB = `import rclpy
from rclpy.node import Node
from std_msgs.msg import String

class MinimalPublisher(Node):
    def __init__(self):
        super().__init__('minimal_pub')
        self.pub = self.create_publisher(
            String, 'chatter', 10)
        self.timer = self.create_timer(
            0.5, self.callback)
        self.count = 0

    def callback(self):
        msg = String()
        msg.data = f'Hello ROS2! #{self.count}'
        self.pub.publish(msg)
        self.get_logger().info(
            f'Publishing: {msg.data}')
        self.count += 1

rclpy.init()
rclpy.spin(MinimalPublisher())`;

const DEFAULT_SUB = `import rclpy
from rclpy.node import Node
from std_msgs.msg import String

class MinimalSubscriber(Node):
    def __init__(self):
        super().__init__('minimal_sub')
        self.sub = self.create_subscription(
            String, 'chatter',
            self.callback, 10)

    def callback(self, msg):
        self.get_logger().info(
            f'Heard: {msg.data}')

rclpy.init()
rclpy.spin(MinimalSubscriber())`;

/* ── Lesson catalog ── */

interface Lesson {
  id: string;
  title: string;
  desc: string;
  pub: string;
  sub: string;
  topic: string;
  msgType: string;
  hz: number;
  genMsg: (i: number) => string;
  logPub: (i: number, msg: string) => string;
  logSub: (msg: string) => string;
}

const LESSONS: Lesson[] = [
  {
    id: "hello",
    title: "Hello Publisher & Subscriber",
    desc: "The minimum viable ROS2 program — publish a string and subscribe to it.",
    pub: DEFAULT_PUB,
    sub: DEFAULT_SUB,
    topic: "chatter",
    msgType: "std_msgs/String",
    hz: 2,
    genMsg: (i) => `Hello ROS2! #${i}`,
    logPub: (i, msg) => `[INFO] [minimal_pub]: Publishing: ${msg}`,
    logSub: (msg) => `[INFO] [minimal_sub]: Heard: ${msg}`,
  },
  {
    id: "cmd_vel",
    title: "Velocity Commands",
    desc: "Publish Twist messages on /cmd_vel to drive a robot — the Nav2 pattern.",
    pub: `import rclpy
from rclpy.node import Node
from geometry_msgs.msg import Twist

class VelocityPublisher(Node):
    def __init__(self):
        super().__init__('vel_pub')
        self.pub = self.create_publisher(
            Twist, 'cmd_vel', 10)
        self.timer = self.create_timer(
            0.5, self.callback)

    def callback(self):
        msg = Twist()
        msg.linear.x = 0.2
        msg.angular.z = 0.1
        self.pub.publish(msg)
        self.get_logger().info(
            f'linear={msg.linear.x:.1f} '
            f'angular={msg.angular.z:.1f}')

rclpy.init()
rclpy.spin(VelocityPublisher())`,
    sub: `import rclpy
from rclpy.node import Node
from geometry_msgs.msg import Twist

class VelocitySubscriber(Node):
    def __init__(self):
        super().__init__('vel_sub')
        self.sub = self.create_subscription(
            Twist, 'cmd_vel',
            self.callback, 10)

    def callback(self, msg):
        self.get_logger().info(
            f'Move: fwd={msg.linear.x:.2f} '
            f'rot={msg.angular.z:.2f}')

rclpy.init()
rclpy.spin(VelocitySubscriber())`,
    topic: "cmd_vel",
    msgType: "geometry_msgs/Twist",
    hz: 2,
    genMsg: (i) => {
      const lx = (0.2 + Math.sin(i * 0.3) * 0.1).toFixed(2);
      const az = (0.1 + Math.cos(i * 0.4) * 0.05).toFixed(2);
      return `linear=${lx} angular=${az}`;
    },
    logPub: (_i, msg) => `[INFO] [vel_pub]: ${msg}`,
    logSub: (msg) => `[INFO] [vel_sub]: Move: fwd=${msg.split("=")[1]?.split(" ")[0]} rot=${msg.split("=")[2]}`,
  },
  {
    id: "sensor",
    title: "Sensor Data (LaserScan)",
    desc: "Simulate a LiDAR node publishing /scan and a safety node reading it.",
    pub: `import rclpy
from rclpy.node import Node
from sensor_msgs.msg import LaserScan

class LidarNode(Node):
    def __init__(self):
        super().__init__('lidar_node')
        self.pub = self.create_publisher(
            LaserScan, 'scan', 10)
        self.timer = self.create_timer(
            0.1, self.callback)

    def callback(self):
        msg = LaserScan()
        msg.range_min = 0.12
        msg.range_max = 3.5
        # simulated ranges
        msg.ranges = [1.2, 0.8, 2.1, 0.3]
        self.pub.publish(msg)
        closest = min(msg.ranges)
        self.get_logger().info(
            f'Scan: closest={closest:.2f}m')

rclpy.init()
rclpy.spin(LidarNode())`,
    sub: `import rclpy
from rclpy.node import Node
from sensor_msgs.msg import LaserScan

class SafetyNode(Node):
    def __init__(self):
        super().__init__('safety_node')
        self.sub = self.create_subscription(
            LaserScan, 'scan',
            self.callback, 10)

    def callback(self, msg):
        closest = min(msg.ranges)
        if closest < 0.5:
            self.get_logger().warn(
                f'OBSTACLE at {closest:.2f}m!')
        else:
            self.get_logger().info(
                f'Clear: {closest:.2f}m')

rclpy.init()
rclpy.spin(SafetyNode())`,
    topic: "scan",
    msgType: "sensor_msgs/LaserScan",
    hz: 3,
    genMsg: (i) => {
      const closest = (0.2 + Math.abs(Math.sin(i * 0.5)) * 2.5).toFixed(2);
      return `closest=${closest}m`;
    },
    logPub: (_i, msg) => `[INFO] [lidar_node]: Scan: ${msg}`,
    logSub: (msg) => {
      const val = parseFloat(msg.split("=")[1]);
      return val < 0.5
        ? `[WARN] [safety_node]: OBSTACLE at ${val.toFixed(2)}m!`
        : `[INFO] [safety_node]: Clear: ${val.toFixed(2)}m`;
    },
  },
];

/* ── Terminal line type ── */
type LogLevel = "info" | "warn" | "err" | "sys";

interface TermLine {
  text: string;
  level: LogLevel;
}

/* ── Component ── */

export function ROS2Code() {
  const [lessonIdx, setLessonIdx] = useState(0);
  const [pubCode, setPubCode] = useState(LESSONS[0].pub);
  const [subCode, setSubCode] = useState(LESSONS[0].sub);
  const [running, setRunning] = useState(false);
  const [pubLines, setPubLines] = useState<TermLine[]>([]);
  const [subLines, setSubLines] = useState<TermLine[]>([]);
  const [msgCount, setMsgCount] = useState(0);

  const simRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countRef = useRef(0);
  const pubEndRef = useRef<HTMLDivElement>(null);
  const subEndRef = useRef<HTMLDivElement>(null);

  const lesson = LESSONS[lessonIdx];

  useEffect(() => {
    pubEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [pubLines]);

  useEffect(() => {
    subEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [subLines]);

  const switchLesson = useCallback((idx: number) => {
    if (simRef.current) {
      clearInterval(simRef.current);
      simRef.current = null;
    }
    setRunning(false);
    setPubLines([]);
    setSubLines([]);
    setMsgCount(0);
    countRef.current = 0;
    setLessonIdx(idx);
    setPubCode(LESSONS[idx].pub);
    setSubCode(LESSONS[idx].sub);
  }, []);

  const run = useCallback(() => {
    const l = LESSONS[lessonIdx];
    setPubLines([{ text: `$ python3 publisher.py`, level: "sys" }]);
    setSubLines([{ text: `$ python3 subscriber.py`, level: "sys" }]);
    setMsgCount(0);
    countRef.current = 0;
    setRunning(true);

    simRef.current = setInterval(() => {
      const i = countRef.current;
      const msg = l.genMsg(i);
      const pubLog = l.logPub(i, msg);
      const subLog = l.logSub(msg);
      const isWarn = subLog.startsWith("[WARN]");

      setPubLines((prev) => [
        ...prev.slice(-150),
        { text: pubLog, level: "info" },
      ]);

      setTimeout(() => {
        setSubLines((prev) => [
          ...prev.slice(-150),
          { text: subLog, level: isWarn ? "warn" : "info" },
        ]);
      }, 120);

      countRef.current++;
      setMsgCount(countRef.current);
    }, 1000 / l.hz);
  }, [lessonIdx]);

  const stop = useCallback(() => {
    if (simRef.current) {
      clearInterval(simRef.current);
      simRef.current = null;
    }
    setRunning(false);
    setPubLines((prev) => [
      ...prev,
      { text: "^C KeyboardInterrupt", level: "err" },
    ]);
    setSubLines((prev) => [
      ...prev,
      { text: "^C KeyboardInterrupt", level: "err" },
    ]);
  }, []);

  useEffect(() => {
    return () => {
      if (simRef.current) clearInterval(simRef.current);
    };
  }, []);

  return (
    <div className="rc">
      {/* Toolbar */}
      <div className="rc__toolbar">
        <div className="rc__toolbarLeft">
          <span className="rc__toolbarTitle">ROS2 Code Simulator</span>
          <span className="rc__toolbarSub">Write &middot; Run &middot; Learn</span>
        </div>
        <div className="rc__toolbarCenter">
          <span className="rc__topicBadge">
            /{lesson.topic}
            <span className="rc__topicType">{lesson.msgType}</span>
          </span>
          {running && (
            <span className="rc__msgCounter">{msgCount} msgs</span>
          )}
        </div>
        <div className="rc__toolbarActions">
          {!running ? (
            <button className="rc__btn rc__btn--run" onClick={run}>
              Run
            </button>
          ) : (
            <button className="rc__btn rc__btn--stop" onClick={stop}>
              Stop
            </button>
          )}
        </div>
      </div>

      {/* Lesson selector */}
      <div className="rc__lessons">
        {LESSONS.map((l, i) => (
          <button
            key={l.id}
            className={`rc__lessonBtn${i === lessonIdx ? " rc__lessonBtn--active" : ""}`}
            onClick={() => switchLesson(i)}
          >
            {l.title}
          </button>
        ))}
      </div>

      {/* Description bar */}
      <div className="rc__desc">{lesson.desc}</div>

      {/* Main split */}
      <div className="rc__split">
        {/* Publisher side */}
        <div className="rc__pane">
          <div className="rc__paneHead rc__paneHead--pub">
            <span className="rc__dot rc__dot--pub" />
            Publisher (Python)
            <span className="rc__fileTag">publisher.py</span>
          </div>
          <div className="rc__editorWrap">
            <div className="rc__lineNums">
              {pubCode.split("\n").map((_, i) => (
                <div key={i}>{i + 1}</div>
              ))}
            </div>
            <textarea
              className="rc__editor"
              value={pubCode}
              onChange={(e) => setPubCode(e.target.value)}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
            />
            <pre
              className="rc__highlight"
              aria-hidden
              dangerouslySetInnerHTML={{ __html: highlight(pubCode) + "\n" }}
            />
          </div>
          <div className="rc__terminal">
            <div className="rc__termHead">
              Terminal 1
              <button
                className="rc__termClear"
                onClick={() => setPubLines([])}
              >
                Clear
              </button>
            </div>
            <div className="rc__termBody">
              {pubLines.map((l, i) => (
                <div key={i} className={`rc__termLine rc__termLine--${l.level}`}>
                  {l.text}
                </div>
              ))}
              <div ref={pubEndRef} />
            </div>
          </div>
        </div>

        {/* Wire visual */}
        <div className="rc__wire">
          <div className={`rc__wireLine${running ? " rc__wireLine--active" : ""}`} />
          <div className="rc__wireLabel">/{lesson.topic}</div>
        </div>

        {/* Subscriber side */}
        <div className="rc__pane">
          <div className="rc__paneHead rc__paneHead--sub">
            <span className="rc__dot rc__dot--sub" />
            Subscriber (Python)
            <span className="rc__fileTag">subscriber.py</span>
          </div>
          <div className="rc__editorWrap">
            <div className="rc__lineNums">
              {subCode.split("\n").map((_, i) => (
                <div key={i}>{i + 1}</div>
              ))}
            </div>
            <textarea
              className="rc__editor"
              value={subCode}
              onChange={(e) => setSubCode(e.target.value)}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
            />
            <pre
              className="rc__highlight"
              aria-hidden
              dangerouslySetInnerHTML={{ __html: highlight(subCode) + "\n" }}
            />
          </div>
          <div className="rc__terminal">
            <div className="rc__termHead">
              Terminal 2
              <button
                className="rc__termClear"
                onClick={() => setSubLines([])}
              >
                Clear
              </button>
            </div>
            <div className="rc__termBody">
              {subLines.map((l, i) => (
                <div key={i} className={`rc__termLine rc__termLine--${l.level}`}>
                  {l.text}
                </div>
              ))}
              <div ref={subEndRef} />
            </div>
          </div>
        </div>
      </div>

      {/* Footer hint */}
      <div className="rc__footer">
        Run in two terminals: <code>python3 publisher.py</code> and{" "}
        <code>python3 subscriber.py</code>
      </div>
    </div>
  );
}
