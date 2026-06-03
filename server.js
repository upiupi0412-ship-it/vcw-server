const express = require("express");
const { createServer } = require("http");
const { Server } = require("socket.io");

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

app.get("/", (req, res) => res.send("Voice Chat Web - Signaling Server ✅"));

// rooms: Map<roomId, Map<userId, { userName, socketId }>>
const rooms = new Map();

io.on("connection", (socket) => {
  let currentRoom = null;
  let currentUserId = null;
  let currentUserName = null;

  // Join room
  socket.on("join", ({ roomId, userId, userName }) => {
    currentRoom = roomId;
    currentUserId = userId;
    currentUserName = userName;

    socket.join(roomId);

    if (!rooms.has(roomId)) rooms.set(roomId, new Map());
    const room = rooms.get(roomId);

    // Send existing peers to new user
    const peers = [];
    for (const [uid, info] of room.entries()) {
      peers.push({ userId: uid, userName: info.userName });
    }
    socket.emit("peers", { peers });

    // Add self to room
    room.set(userId, { userName, socketId: socket.id });

    // Notify others
    socket.to(roomId).emit("user-joined", { userId, userName });
  });

  // WebRTC signaling: forward to target
  socket.on("offer", ({ toUserId, sdp }) => {
    const room = rooms.get(currentRoom);
    if (!room) return;
    const target = room.get(toUserId);
    if (target) {
      io.to(target.socketId).emit("offer", {
        fromUserId: currentUserId,
        userName: currentUserName,
        sdp
      });
    }
  });

  socket.on("answer", ({ toUserId, sdp }) => {
    const room = rooms.get(currentRoom);
    if (!room) return;
    const target = room.get(toUserId);
    if (target) {
      io.to(target.socketId).emit("answer", {
        fromUserId: currentUserId,
        sdp
      });
    }
  });

  socket.on("ice-candidate", ({ toUserId, candidate }) => {
    const room = rooms.get(currentRoom);
    if (!room) return;
    const target = room.get(toUserId);
    if (target) {
      io.to(target.socketId).emit("ice-candidate", {
        fromUserId: currentUserId,
        candidate
      });
    }
  });

  // Media state broadcast
  socket.on("media-state", (data) => {
    socket.to(currentRoom).emit("media-state", {
      userId: currentUserId,
      ...data
    });
  });

  // ── チャット: 同じ部屋の他の全員に転送 ──────────────────────────────
  socket.on("chat", ({ text, ts }) => {
    if (!currentRoom || !currentUserId) return;
    socket.to(currentRoom).emit("chat", {
      userId: currentUserId,
      userName: currentUserName,
      text,
      ts: ts || Date.now()
    });
  });

  // Disconnect / leave
  const handleLeave = () => {
    if (!currentRoom || !currentUserId) return;
    const room = rooms.get(currentRoom);
    if (room) {
      room.delete(currentUserId);
      if (room.size === 0) rooms.delete(currentRoom);
    }
    socket.to(currentRoom).emit("user-left", {
      userId: currentUserId,
      userName: currentUserName
    });
    currentRoom = null;
    currentUserId = null;
  };

  socket.on("leave", handleLeave);
  socket.on("disconnect", handleLeave);
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`Signaling server running on port ${PORT}`);
});
