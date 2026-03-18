const socketIO = require("socket.io");

function initializeSocket(server) {
  const io = socketIO(server);

  io.on("connection", (socket) => {
    console.log("Client connected:", socket.id);

    socket.on("disconnect", () => {
      console.log("Client disconnected:", socket.id);
    });
  });

  return io;
}

async function notifyClientsOfChanges(changedItems) {
  if (!global.io || changedItems.length === 0) return;

  const changedItemIds = changedItems.map((item) => item.item_id);
  global.io.emit("data-updated", {
    itemIds: changedItemIds,
    timestamp: new Date().toISOString(),
  });

  console.log(`Notified clients about ${changedItemIds.length} updated items`);
}

module.exports = { initializeSocket, notifyClientsOfChanges };

