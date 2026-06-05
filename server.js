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

// ── 掲示板: 全部屋共通で保持 ──────────────────────────────────────────
// board: Map<postId, { postId, userId, userName, text, ts }>
// ※ Render は再起動でメモリリセットされるが、1日中保持という要件を
//    「サーバーが動いている間は保持」として実装する
const board = new Map();
const BOARD_MAX = 200; // 最大件数（古いものを自動削除）

function getBoardArray() {
  return Array.from(board.values()).sort((a, b) => a.ts - b.ts);
}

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

    const peers = [];
    for (const [uid, info] of room.entries()) {
      peers.push({ userId: uid, userName: info.userName });
    }
    socket.emit("peers", { peers });

    room.set(userId, { userName, socketId: socket.id });
    socket.to(roomId).emit("user-joined", { userId, userName });

    // 入室時に掲示板の現在の投稿を送る
    socket.emit("board-init", getBoardArray());
  });

  // WebRTC signaling
  socket.on("offer", ({ toUserId, sdp }) => {
    const room = rooms.get(currentRoom);
    if (!room) return;
    const target = room.get(toUserId);
    if (target) io.to(target.socketId).emit("offer", { fromUserId: currentUserId, userName: currentUserName, sdp });
  });

  socket.on("answer", ({ toUserId, sdp }) => {
    const room = rooms.get(currentRoom);
    if (!room) return;
    const target = room.get(toUserId);
    if (target) io.to(target.socketId).emit("answer", { fromUserId: currentUserId, sdp });
  });

  socket.on("ice-candidate", ({ toUserId, candidate }) => {
    const room = rooms.get(currentRoom);
    if (!room) return;
    const target = room.get(toUserId);
    if (target) io.to(target.socketId).emit("ice-candidate", { fromUserId: currentUserId, candidate });
  });

  socket.on("media-state", (data) => {
    socket.to(currentRoom).emit("media-state", { userId: currentUserId, ...data });
  });

  socket.on("chat", ({ text, ts }) => {
    if (!currentRoom || !currentUserId) return;
    socket.to(currentRoom).emit("chat", {
      userId: currentUserId,
      userName: currentUserName,
      text,
      ts: ts || Date.now()
    });
  });

  // ── 掲示板: 投稿 ─────────────────────────────────────────────────────
  socket.on("board-post", ({ text }) => {
    if (!currentUserId || !text || !text.trim()) return;
    const postId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const post = {
      postId,
      userId: currentUserId,
      userName: currentUserName,
      text: text.trim().slice(0, 500),
      ts: Date.now()
    };
    board.set(postId, post);

    // 上限超えたら一番古い投稿を削除
    if (board.size > BOARD_MAX) {
      const oldest = getBoardArray()[0];
      board.delete(oldest.postId);
    }

    // 全員（自分含む）にブロードキャスト
    io.emit("board-new-post", post);
  });

  // ── 掲示板: 削除 ─────────────────────────────────────────────────────
  socket.on("board-delete", ({ postId }) => {
    const post = board.get(postId);
    if (!post) return;
    // 自分の投稿のみ削除可能
    if (post.userId !== currentUserId) return;
    board.delete(postId);
    // 全員に削除を通知
    io.emit("board-post-deleted", { postId });
  });

  // Disconnect / leave
  const handleLeave = () => {
    if (!currentRoom || !currentUserId) return;
    const room = rooms.get(currentRoom);
    if (room) {
      room.delete(currentUserId);
      if (room.size === 0) rooms.delete(currentRoom);
    }
    socket.to(currentRoom).emit("user-left", { userId: currentUserId, userName: currentUserName });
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