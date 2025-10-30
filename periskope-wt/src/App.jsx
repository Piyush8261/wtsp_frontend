import React, { useEffect, useState, useRef } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { io } from "socket.io-client";

const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:5000";
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || "http://localhost:5000";


export default function App() {
  const [userId, setUserId] = useState("");
  const [loggedInUser, setLoggedInUser] = useState(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [status, setStatus] = useState(null);
  const [lastRawQr, setLastRawQr] = useState(null);
  const socketRef = useRef(null);

  // Multi-session
  const [sessions, setSessions] = useState([]);

  // Groups/chats/message state
  const [chats, setChats] = useState([]);
  const [loadingChats, setLoadingChats] = useState(false);
  const [selectedGroups, setSelectedGroups] = useState([]);
  const [search, setSearch] = useState("");
  const [text, setText] = useState("");
  const [file, setFile] = useState(null);
  const [scheduleTime, setScheduleTime] = useState("");
  const [delay, setDelay] = useState(5);

  // Utility
  const cleanQrString = (raw) =>
    raw ? String(raw).replace(/[\u0000-\u001F\u007F\u200B-\u200F\uFEFF]/g, "").trim() : "";

  // Load Linked WhatsApp Sessions/Devices
  const loadSessions = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/messages/sessions`);
      const data = await res.json();
      if (Array.isArray(data)) setSessions(data);
      else setSessions([]);
    } catch (e) {
      setSessions([]);
    }
  };

  useEffect(() => {
    loadSessions();
    const interval = setInterval(loadSessions, 10000); // refresh session list every 10s
    return () => clearInterval(interval);
  }, []);

  // Socket setup
  useEffect(() => {
    if (!loggedInUser) return;
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }
    const socket = io(SOCKET_URL, {
      transports: ["websocket"],
      autoConnect: true,
      query: { userId: loggedInUser },
      forceNew: true,
    });
    socketRef.current = socket;
    socket.on("connect", () => setSocketConnected(true));
    socket.on("disconnect", () => setSocketConnected(false));
    socket.on("wa:qr", (payload) => {
      if (payload && payload.qr) setLastRawQr(payload.qr);
      if (payload && payload.userId === loggedInUser && payload.qr) {
        setStatus((prev) => ({ ...(prev || {}), ready: false, qr: payload.qr }));
      }
    });
    socket.on("wa:ready", (payload) => {
      if (payload && payload.userId === loggedInUser) {
        setStatus({ ready: true, qr: null });
        setLastRawQr(null);
      }
    });
    socket.on("wa:authenticated", (payload) => {
      if (payload && payload.userId === loggedInUser) {
        setStatus({ ready: true, qr: null });
        setLastRawQr(null);
      }
    });
    socket.on("wa:disconnected", (payload) => {
      if (payload && payload.userId === loggedInUser) setStatus({ ready: false, qr: null });
    });
    return () => {
      socket.off();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [loggedInUser]);

  // Status polling but preserving QR if already set from socket
  useEffect(() => {
    if (!loggedInUser) return;
    let active = true;
    const fetchStatus = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/messages/status?userId=${loggedInUser}`);
        const data = await res.json();
        if (!active) return;
        setStatus(prev => {
          if (prev?.qr && !data.qr) return prev;
          return { ...prev, ...data };
        });
      } catch (e) {}
    };
    fetchStatus();
    const intervalId = setInterval(fetchStatus, 3000);
    return () => {
      active = false;
      clearInterval(intervalId);
    };
  }, [loggedInUser]);

  const handleLogin = (e) => {
    e.preventDefault();
    if (!userId.trim()) {
      alert("Enter a userId to identify your session");
      return;
    }
    setLoggedInUser(userId.trim());
    setStatus(null);
    setLastRawQr(null);
  };

  // Load WhatsApp chats (groups)
  const loadChats = async () => {
    if (!loggedInUser) {
      alert("Please link your WhatsApp by entering userId and clicking Link");
      return;
    }
    setLoadingChats(true);
    try {
      const res = await fetch(`${API_BASE}/api/messages/chats?userId=${loggedInUser}`);
      const data = await res.json();
      if (!res.ok) {
        const errMsg = data?.error || "Failed to load chats";
        throw new Error(errMsg);
      }
      if (!Array.isArray(data)) {
        throw new Error("Unexpected response format from server");
      }
      // Deduplicate by chat name (case-insensitive)
      const uniqueByName = [];
      const seenNames = new Set();
      for (const c of data) {
        const nameKey = (c?.name ?? "").toLowerCase().trim();
        if (nameKey && !seenNames.has(nameKey)) {
          seenNames.add(nameKey);
          uniqueByName.push(c);
        }
      }
      setChats(uniqueByName);
    } catch (e) {
      alert("Failed to load chats: " + e.message);
    } finally {
      setLoadingChats(false);
    }
  };

  const handleGroupSelect = (groupName) => {
    setSelectedGroups((prev) =>
      prev.includes(groupName) ? prev.filter((g) => g !== groupName) : [...prev, groupName]
    );
  };

  const handleSubmit = async (e) => {
  e.preventDefault();
  if (!loggedInUser) {
    alert("Please link your WhatsApp first");
    return;
  }
  if (selectedGroups.length === 0) {
    alert("No groups selected, message not scheduled");
    return; // <-- prevent further execution and scheduling
  }
  // rest of your code to schedule message
  const fd = new FormData();
  fd.append("userId", loggedInUser);
  fd.append("text", text);
  if (scheduleTime) {
    const localDate = new Date(scheduleTime);
    const utcDate = new Date(localDate.getTime() - localDate.getTimezoneOffset() * 60000);
    fd.append("scheduleTime", utcDate.toISOString());
  } else {
    fd.append("scheduleTime", new Date().toISOString());
  }
  fd.append("delay", Number(delay) || 5);
  selectedGroups.forEach((g) => fd.append("group[]", g));
  if (file) fd.append("media", file);

  try {
    const res = await fetch(`${API_BASE}/api/messages/schedule`, {
      method: "POST",
      body: fd,
    });
    if (res.ok) {
      alert("Message scheduled!");
      setText("");
      setFile(null);
      setSelectedGroups([]);
      setScheduleTime("");
      setDelay(5);
    } else {
      const errorText = await res.text();
      alert("Failed to schedule: " + errorText);
    }
  } catch {
    alert("Request failed");
  }
};


  // Compose the actual QR value to show
  const cleanedQr = (!status?.ready && lastRawQr)
    ? cleanQrString(lastRawQr)
    : (!status?.ready && status?.qr)
      ? cleanQrString(status.qr)
      : "";

  return (
    <div className="min-h-screen p-6 flex flex-col items-center bg-white text-black">
      <div className="max-w-6xl w-full">
        <header className="flex flex-col gap-2 mb-6">
          <div className="flex justify-between items-center">
            <h1 className="text-2xl font-bold">Message Scheduler</h1>
            <form onSubmit={handleLogin} className="flex space-x-2 bg-black text-white rounded px-3 py-2">
              <input
                className="bg-transparent outline-none text-white placeholder-gray-300"
                placeholder="Enter userId"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
              />
              <button type="submit" className="bg-white text-black px-3 py-1 rounded">
                Link
              </button>
            </form>
          </div>
          <div className="flex gap-3 items-center flex-wrap">
            <span className="font-semibold">Linked Sessions:</span>
            {sessions.length === 0 ? (
              <span className="text-gray-400 text-sm">No linked devices.</span>
            ) : (
              sessions.map(session => (
                <button
                  key={session.userId}
                  className={`border px-2 py-1 rounded ${loggedInUser === session.userId ? "bg-black text-white" : "bg-gray-200 text-black"} transition`}
                  onClick={() => {
                    setLoggedInUser(session.userId);
                    setStatus(null);
                    setLastRawQr(null);
                    setChats([]);
                    setSelectedGroups([]);
                    setText(""); setFile(null);
                  }}
                  disabled={loggedInUser === session.userId}
                >
                  {session.userId} {session.ready ? "✅" : "🟠"}
                </button>
              ))
            )}
          </div>
        </header>

        {!loggedInUser ? (
          <div className="p-6 rounded border bg-gray-100 text-center text-gray-600">
            Enter a userId above and click Link to begin.
          </div>
        ) : !status?.ready ? (
          <div className="flex justify-center items-center min-h-[60vh]">
            <div className="bg-black text-white p-8 rounded text-center shadow-lg">
              <h2 className="mb-4 font-medium text-xl">Scan QR code for user: {loggedInUser}</h2>
              {cleanedQr ?
                <QRCodeCanvas value={cleanedQr} size={240} includeMargin />
                : <p>Waiting for QR...</p>
              }
              <p className="mt-5 text-xs text-gray-400">
                Socket: {socketConnected ? "connected" : "disconnected"}
              </p>
            </div>
          </div>
        ) : null}

        {status?.ready && loggedInUser && (
          <div className="border p-6 rounded shadow bg-white">
            <div className="flex gap-6">
              <div className="w-1/3 border-r pr-4">
                <div className="flex justify-between items-center mb-3">
                  <h3 className="font-semibold">Groups</h3>
                  <div className="flex gap-2 items-center">
                    <button className="text-sm px-2 py-1 border rounded" onClick={loadChats} disabled={loadingChats}>
                      {loadingChats ? "Loading..." : "Load"}
                    </button>
                    <span className="text-xs px-2 py-1 bg-black text-white rounded">{selectedGroups.length}</span>
                  </div>
                </div>
                <input
                  type="text"
                  placeholder="Search..."
                  className="w-full mb-3 p-2 border rounded"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <div className="max-h-[420px] overflow-auto">
                  {chats.length ? (
                    chats
                      .filter((c) => c.isGroup && c.name.toLowerCase().includes(search.toLowerCase()))
                      .map((c) => (
                        <label key={c.id} className="flex items-center gap-2 py-2 px-2 hover:bg-gray-50 rounded cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedGroups.includes(c.name)}
                            onChange={() => handleGroupSelect(c.name)}
                          />
                          <span>{c.name}</span>
                        </label>
                      ))
                  ) : (
                    <p className="text-sm text-gray-500">No groups loaded</p>
                  )}
                </div>
              </div>

              <div className="w-2/3 pl-4">
                <form onSubmit={handleSubmit} className="space-y-4">
                  <label className="block">
                    <div className="font-medium mb-1">Message</div>
                    <textarea
                      rows={3}
                      className="w-full p-2 border rounded"
                      placeholder="Type your message..."
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                    />
                  </label>
                  <label className="block">
                    <div className="font-medium mb-1">Attach media</div>
                    <input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label>
                      <div className="font-medium mb-1">Schedule time (local)</div>
                      <input
                        type="datetime-local"
                        className="w-full p-2 border rounded"
                        value={scheduleTime}
                        onChange={(e) => setScheduleTime(e.target.value)}
                      />
                    </label>
                    <label>
                      <div className="font-medium mb-1">Delay between groups (sec)</div>
                      <input
                        type="number"
                        min="1"
                        className="w-full p-2 border rounded"
                        value={delay}
                        onChange={(e) => setDelay(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="border p-3 rounded bg-gray-50 text-black">
                    <h4 className="font-medium mb-2">Preview</h4>
                    <div className="mb-2">
                      <div className="text-xs text-gray-600 mb-1">To groups:</div>
                      <div className="text-sm">{selectedGroups.length ? selectedGroups.join(", ") : <em>No groups selected</em>}</div>
                    </div>
                    <div className="mb-2">
                      <div className="text-xs text-gray-600 mb-1">Message:</div>
                      <div className="text-sm whitespace-pre-wrap">{text || <em>No message</em>}</div>
                    </div>
                    <div>
                      <div className="text-xs text-gray-600 mb-1">Attachment:</div>
                      {file ? (
                        file.type.startsWith("image/") ? (
                          <img src={URL.createObjectURL(file)} alt="media preview" className="max-h-40 rounded" />
                        ) : (
                          <div>{file.name}</div>
                        )
                      ) : (
                        <div className="text-sm text-gray-500">No file attached</div>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-3">
                    <button type="submit" className="px-4 py-2 border rounded">
                      Schedule
                    </button>
                    <button
                      type="button"
                      className="px-4 py-2 border rounded"
                      onClick={() => {
                        setText("");
                        setFile(null);
                        setSelectedGroups([]);
                        setScheduleTime("");
                        setDelay(5);
                      }}
                    >
                      Reset
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
