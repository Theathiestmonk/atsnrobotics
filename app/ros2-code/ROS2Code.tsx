"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import "./ros2-code.css";

/* ── Syntax highlighting ── */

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
  scaffold: string;
  solution: string;
  subScaffold: string;
  subSolution: string;
  pubFile: string;
  subFile: string;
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
    desc: "Write a publisher that sends String messages on /chatter, and a subscriber that prints them.",
    scaffold: `import rclpy
from rclpy.node import Node
from std_msgs.msg import String

# TODO: Create a class MinimalPublisher(Node)
#
# In __init__:
#   - Call super().__init__('minimal_pub')
#   - Create a publisher: self.create_publisher(String, 'chatter', 10)
#   - Create a timer: self.create_timer(0.5, self.callback)
#   - Initialize self.count = 0
#
# In callback:
#   - Create a String() message
#   - Set msg.data = f'Hello ROS2! #{self.count}'
#   - Publish with self.pub.publish(msg)
#   - Log with self.get_logger().info(...)
#   - Increment self.count


# TODO: Initialize rclpy and spin the node
`,
    solution: DEFAULT_PUB,
    subScaffold: `import rclpy
from rclpy.node import Node
from std_msgs.msg import String

# TODO: Create a class MinimalSubscriber(Node)
#
# In __init__:
#   - Call super().__init__('minimal_sub')
#   - Create a subscription:
#     self.create_subscription(String, 'chatter', self.callback, 10)
#
# In callback(self, msg):
#   - Log the message: self.get_logger().info(f'Heard: {msg.data}')


# TODO: Initialize rclpy and spin the node
`,
    subSolution: DEFAULT_SUB,
    pubFile: "publisher.py",
    subFile: "subscriber.py",
    topic: "chatter",
    msgType: "std_msgs/String",
    hz: 2,
    genMsg: (i) => `Hello ROS2! #${i}`,
    logPub: (_i, msg) => `[INFO] [minimal_pub]: Publishing: ${msg}`,
    logSub: (msg) => `[INFO] [minimal_sub]: Heard: ${msg}`,
  },
  {
    id: "cmd_vel",
    title: "Velocity Commands",
    desc: "Publish Twist messages on /cmd_vel to drive a robot — the Nav2 pattern.",
    scaffold: `import rclpy
from rclpy.node import Node
from geometry_msgs.msg import Twist

# TODO: Create a class VelocityPublisher(Node)
#
# In __init__:
#   - Call super().__init__('vel_pub')
#   - Create a publisher: self.create_publisher(Twist, 'cmd_vel', 10)
#   - Create a timer: self.create_timer(0.5, self.callback)
#
# In callback:
#   - Create a Twist() message
#   - Set msg.linear.x = 0.2 (forward speed)
#   - Set msg.angular.z = 0.1 (turn rate)
#   - Publish and log the values


# TODO: Initialize rclpy and spin the node
`,
    solution: `import rclpy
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
    subScaffold: `import rclpy
from rclpy.node import Node
from geometry_msgs.msg import Twist

# TODO: Create a class VelocitySubscriber(Node)
#
# In __init__:
#   - Call super().__init__('vel_sub')
#   - Subscribe to 'cmd_vel' with Twist type
#
# In callback(self, msg):
#   - Log msg.linear.x and msg.angular.z


# TODO: Initialize rclpy and spin the node
`,
    subSolution: `import rclpy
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
    pubFile: "vel_publisher.py",
    subFile: "vel_subscriber.py",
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
    desc: "Simulate a LiDAR node publishing /scan and a safety node that warns on close obstacles.",
    scaffold: `import rclpy
from rclpy.node import Node
from sensor_msgs.msg import LaserScan

# TODO: Create a class LidarNode(Node)
#
# In __init__:
#   - Call super().__init__('lidar_node')
#   - Create a publisher for LaserScan on topic 'scan'
#   - Create a timer at 0.1s interval
#
# In callback:
#   - Create a LaserScan() message
#   - Set msg.range_min = 0.12
#   - Set msg.range_max = 3.5
#   - Set msg.ranges = [1.2, 0.8, 2.1, 0.3]
#   - Publish and log the closest range


# TODO: Initialize rclpy and spin the node
`,
    solution: `import rclpy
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
        msg.ranges = [1.2, 0.8, 2.1, 0.3]
        self.pub.publish(msg)
        closest = min(msg.ranges)
        self.get_logger().info(
            f'Scan: closest={closest:.2f}m')

rclpy.init()
rclpy.spin(LidarNode())`,
    subScaffold: `import rclpy
from rclpy.node import Node
from sensor_msgs.msg import LaserScan

# TODO: Create a class SafetyNode(Node)
#
# In __init__:
#   - Call super().__init__('safety_node')
#   - Subscribe to 'scan' with LaserScan type
#
# In callback(self, msg):
#   - Find closest = min(msg.ranges)
#   - If closest < 0.5: log a warning
#   - Otherwise: log that it's clear


# TODO: Initialize rclpy and spin the node
`,
    subSolution: `import rclpy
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
    pubFile: "lidar_node.py",
    subFile: "safety_node.py",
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

/* ── Interactive Terminal ── */

function Terminal({
  label,
  lines,
  setLines,
  endRef,
  running,
  onRun,
  onStop,
  validCmd,
  hint,
}: {
  label: string;
  lines: TermLine[];
  setLines: React.Dispatch<React.SetStateAction<TermLine[]>>;
  endRef: React.RefObject<HTMLDivElement | null>;
  running: boolean;
  onRun: () => void;
  onStop: () => void;
  validCmd: string;
  hint: string;
}) {
  const [input, setInput] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = useCallback(() => {
    const cmd = input.trim();
    if (!cmd) return;

    setHistory((prev) => [cmd, ...prev.slice(0, 50)]);
    setHistIdx(-1);
    setLines((prev) => [...prev, { text: `$ ${cmd}`, level: "sys" }]);

    if (cmd === validCmd) {
      onRun();
    } else if (cmd === "clear") {
      setLines([]);
    } else if (cmd === "ls") {
      setLines((prev) => [
        ...prev,
        { text: validCmd.replace("python3 ", ""), level: "info" },
      ]);
    } else if (cmd === "help") {
      setLines((prev) => [
        ...prev,
        { text: `Available commands:`, level: "info" },
        { text: `  ${validCmd}  — run the program`, level: "info" },
        { text: `  ls           — list files`, level: "info" },
        { text: `  clear        — clear terminal`, level: "info" },
        { text: `  Ctrl+C       — stop running program`, level: "info" },
      ]);
    } else {
      setLines((prev) => [
        ...prev,
        { text: `bash: ${cmd.split(" ")[0]}: command not found`, level: "err" },
        { text: `Type "help" for available commands`, level: "sys" },
      ]);
    }
    setInput("");
  }, [input, validCmd, onRun, setLines]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleSubmit();
      } else if (e.key === "c" && e.ctrlKey) {
        e.preventDefault();
        if (running) {
          onStop();
        } else {
          setLines((prev) => [...prev, { text: `$ ${input}^C`, level: "sys" }]);
          setInput("");
        }
      } else if (e.key === "l" && e.ctrlKey) {
        e.preventDefault();
        setLines([]);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (history.length > 0) {
          const next = Math.min(histIdx + 1, history.length - 1);
          setHistIdx(next);
          setInput(history[next]);
        }
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (histIdx > 0) {
          const next = histIdx - 1;
          setHistIdx(next);
          setInput(history[next]);
        } else {
          setHistIdx(-1);
          setInput("");
        }
      }
    },
    [handleSubmit, running, onStop, input, history, histIdx, setLines],
  );

  const focusInput = useCallback(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <div className="rc__terminal" onClick={focusInput}>
      <div className="rc__termHead">
        <span>
          {label}
          {running && <span className="rc__termRunning">running</span>}
        </span>
        <button className="rc__termClear" onClick={() => setLines([])}>
          Clear
        </button>
      </div>
      <div className="rc__termBody" onClick={focusInput}>
        {lines.map((l, i) => (
          <div key={i} className={`rc__termLine rc__termLine--${l.level}`}>
            {l.text}
          </div>
        ))}
        <div ref={endRef} />
        {!running && (
          <div className="rc__prompt">
            <span className="rc__promptSymbol">$&nbsp;</span>
            <input
              ref={inputRef}
              className="rc__promptInput"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={hint}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
            />
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Main Component ── */

export function ROS2Code() {
  const [lessonIdx, setLessonIdx] = useState(0);
  const [pubCode, setPubCode] = useState(LESSONS[0].scaffold);
  const [subCode, setSubCode] = useState(LESSONS[0].subScaffold);
  const [showPubSolution, setShowPubSolution] = useState(false);
  const [showSubSolution, setShowSubSolution] = useState(false);
  const [pubRunning, setPubRunning] = useState(false);
  const [subRunning, setSubRunning] = useState(false);
  const [pubLines, setPubLines] = useState<TermLine[]>([]);
  const [subLines, setSubLines] = useState<TermLine[]>([]);
  const [msgCount, setMsgCount] = useState(0);

  const pubSimRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const subSimRef = useRef<ReturnType<typeof setInterval> | null>(null);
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

  const stopPub = useCallback(() => {
    if (pubSimRef.current) {
      clearInterval(pubSimRef.current);
      pubSimRef.current = null;
    }
    setPubRunning(false);
    setPubLines((prev) => [
      ...prev,
      { text: "^C KeyboardInterrupt", level: "err" },
      { text: "Process finished.", level: "sys" },
    ]);
  }, []);

  const stopSub = useCallback(() => {
    if (subSimRef.current) {
      clearInterval(subSimRef.current);
      subSimRef.current = null;
    }
    setSubRunning(false);
    setSubLines((prev) => [
      ...prev,
      { text: "^C KeyboardInterrupt", level: "err" },
      { text: "Process finished.", level: "sys" },
    ]);
  }, []);

  const runPub = useCallback(() => {
    const l = LESSONS[lessonIdx];
    countRef.current = 0;
    setMsgCount(0);
    setPubRunning(true);
    setPubLines((prev) => [
      ...prev,
      { text: `Initializing ROS2 node 'minimal_pub'...`, level: "sys" },
    ]);

    pubSimRef.current = setInterval(() => {
      const i = countRef.current;
      const msg = l.genMsg(i);
      const pubLog = l.logPub(i, msg);

      setPubLines((prev) => [
        ...prev.slice(-150),
        { text: pubLog, level: "info" },
      ]);

      if (subSimRef.current) {
        setTimeout(() => {
          const subLog = l.logSub(msg);
          const isWarn = subLog.startsWith("[WARN]");
          setSubLines((prev) => [
            ...prev.slice(-150),
            { text: subLog, level: isWarn ? "warn" : "info" },
          ]);
        }, 80 + Math.random() * 60);
      }

      countRef.current++;
      setMsgCount(countRef.current);
    }, 1000 / l.hz);
  }, [lessonIdx]);

  const runSub = useCallback(() => {
    setSubRunning(true);
    setSubLines((prev) => [
      ...prev,
      { text: `Initializing ROS2 node 'minimal_sub'...`, level: "sys" },
      { text: `Subscribed to /${LESSONS[lessonIdx].topic}`, level: "sys" },
      { text: `Waiting for messages...`, level: "sys" },
    ]);
    subSimRef.current = setInterval(() => {}, 100000);
  }, [lessonIdx]);

  const switchLesson = useCallback((idx: number) => {
    if (pubSimRef.current) clearInterval(pubSimRef.current);
    if (subSimRef.current) clearInterval(subSimRef.current);
    pubSimRef.current = null;
    subSimRef.current = null;
    setPubRunning(false);
    setSubRunning(false);
    setPubLines([]);
    setSubLines([]);
    setMsgCount(0);
    countRef.current = 0;
    setLessonIdx(idx);
    setPubCode(LESSONS[idx].scaffold);
    setSubCode(LESSONS[idx].subScaffold);
    setShowPubSolution(false);
    setShowSubSolution(false);
  }, []);

  useEffect(() => {
    return () => {
      if (pubSimRef.current) clearInterval(pubSimRef.current);
      if (subSimRef.current) clearInterval(subSimRef.current);
    };
  }, []);

  const bothRunning = pubRunning && subRunning;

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
          {bothRunning && (
            <span className="rc__msgCounter">{msgCount} msgs</span>
          )}
        </div>
        <div className="rc__toolbarActions">
          {pubRunning || subRunning ? (
            <button
              className="rc__btn rc__btn--stop"
              onClick={() => {
                if (pubRunning) stopPub();
                if (subRunning) stopSub();
              }}
            >
              Stop All
            </button>
          ) : null}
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
            <span className="rc__fileTag">{lesson.pubFile}</span>
            <button
              className="rc__solutionBtn"
              onClick={() => {
                if (showPubSolution) {
                  setPubCode(lesson.scaffold);
                  setShowPubSolution(false);
                } else {
                  setPubCode(lesson.solution);
                  setShowPubSolution(true);
                }
              }}
            >
              {showPubSolution ? "Reset" : "Show Solution"}
            </button>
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
          <Terminal
            label="Terminal 1"
            lines={pubLines}
            setLines={setPubLines}
            endRef={pubEndRef}
            running={pubRunning}
            onRun={runPub}
            onStop={stopPub}
            validCmd={`python3 ${lesson.pubFile}`}
            hint={`python3 ${lesson.pubFile}`}
          />
        </div>

        {/* Wire visual */}
        <div className="rc__wire">
          <div className={`rc__wireLine${bothRunning ? " rc__wireLine--active" : ""}`} />
          <div className="rc__wireLabel">/{lesson.topic}</div>
        </div>

        {/* Subscriber side */}
        <div className="rc__pane">
          <div className="rc__paneHead rc__paneHead--sub">
            <span className="rc__dot rc__dot--sub" />
            Subscriber (Python)
            <span className="rc__fileTag">{lesson.subFile}</span>
            <button
              className="rc__solutionBtn"
              onClick={() => {
                if (showSubSolution) {
                  setSubCode(lesson.subScaffold);
                  setShowSubSolution(false);
                } else {
                  setSubCode(lesson.subSolution);
                  setShowSubSolution(true);
                }
              }}
            >
              {showSubSolution ? "Reset" : "Show Solution"}
            </button>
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
          <Terminal
            label="Terminal 2"
            lines={subLines}
            setLines={setSubLines}
            endRef={subEndRef}
            running={subRunning}
            onRun={runSub}
            onStop={stopSub}
            validCmd={`python3 ${lesson.subFile}`}
            hint={`python3 ${lesson.subFile}`}
          />
        </div>
      </div>

      {/* Footer hint */}
      <div className="rc__footer">
        Type <code>python3 {lesson.pubFile}</code> in Terminal 1 and{" "}
        <code>python3 {lesson.subFile}</code> in Terminal 2 — then{" "}
        <code>Ctrl+C</code> to stop. Try <code>help</code> or <code>ls</code>.
      </div>
    </div>
  );
}
