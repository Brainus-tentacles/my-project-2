import { decryptEnvelope, deriveCircleKey, encryptEnvelope, generateRandomId } from './crypto.js';
import { STORAGE_KEY } from './store.js';

const CHANNEL_NAME = 'closed_aim_network_v1';

export function createClosedNetworkTransport({
  store,
  onNewIncomingMessages = () => {},
  getOpenThreadIds = () => [],
  fetchImpl = globalThis.fetch ? globalThis.fetch.bind(globalThis) : null
}) {
  let bc = null;
  const seenRelayPackets = new Set();

  if (typeof globalThis.BroadcastChannel !== 'undefined') {
    bc = new globalThis.BroadcastChannel(CHANNEL_NAME);
    bc.onmessage = async (event) => {
      const data = event?.data;
      if (!data || data.type !== 'ENCRYPTED_PACKET' || !data.envelope) return;
      const state = store.getState();
      const circle = state.circles[data.circleId];
      if (!circle) return;
      try {
        const key = await deriveCircleKey(circle.secretB64, circle.saltB64);
        const decrypted = await decryptEnvelope(key, data.envelope);
        const { newlyAdded } = store.mergeRemoteData(
          circle.circleId,
          decrypted,
          getOpenThreadIds()
        );
        if (newlyAdded.length > 0) {
          onNewIncomingMessages(newlyAdded, circle.circleId);
        }
      } catch {
        // Ignore packets for circles we don't hold the matching key for
      }
    };
  }

  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('storage', (ev) => {
      if (ev.key === STORAGE_KEY) {
        store.reloadFromStorage();
      }
    });
  }

  async function broadcastDelta(circle, payload) {
    if (!circle) return;
    const key = await deriveCircleKey(circle.secretB64, circle.saltB64);
    const packetId = generateRandomId('pkt');
    const envelope = await encryptEnvelope(key, payload, {
      circleId: circle.circleId,
      packetId
    });

    if (bc) {
      bc.postMessage({
        type: 'ENCRYPTED_PACKET',
        circleId: circle.circleId,
        envelope
      });
    }

    if (circle.relayUrl && fetchImpl) {
      await pushToPrivateRelay(circle.relayUrl, circle.circleId, packetId, envelope);
    }
  }

  async function pushToPrivateRelay(relayUrl, circleId, packetId, envelope) {
    if (!relayUrl || !fetchImpl) return null;
    const base = relayUrl.replace(/\/+$/, '');
    const resp = await fetchImpl(`${base}/api/packets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ circleId, packetId, envelope })
    });
    if (!resp.ok) {
      throw new Error(`Private relay upload failed (${resp.status})`);
    }
    seenRelayPackets.add(packetId);
    return resp.json();
  }

  async function pullFromPrivateRelay(circle, since = 0) {
    if (!circle || !circle.relayUrl || !fetchImpl) {
      return { downloadedPackets: 0, downloadedMessages: 0 };
    }
    const base = circle.relayUrl.replace(/\/+$/, '');
    const resp = await fetchImpl(
      `${base}/api/packets?circleId=${encodeURIComponent(circle.circleId)}&since=${encodeURIComponent(since)}`
    );
    if (!resp.ok) {
      throw new Error(`Private relay fetch failed (${resp.status})`);
    }
    const data = await resp.json();
    const packets = Array.isArray(data.packets) ? data.packets : [];
    if (packets.length === 0) {
      return { downloadedPackets: 0, downloadedMessages: 0 };
    }

    const key = await deriveCircleKey(circle.secretB64, circle.saltB64);
    let downloadedPackets = 0;
    let downloadedMessages = 0;

    for (const pkt of packets) {
      if (pkt.packetId && seenRelayPackets.has(pkt.packetId)) continue;
      try {
        const decrypted = await decryptEnvelope(key, pkt.envelope);
        const { newlyAdded } = store.mergeRemoteData(
          circle.circleId,
          decrypted,
          getOpenThreadIds()
        );
        if (pkt.packetId) seenRelayPackets.add(pkt.packetId);
        downloadedPackets += 1;
        downloadedMessages += newlyAdded.length;
        if (newlyAdded.length > 0) {
          onNewIncomingMessages(newlyAdded, circle.circleId);
        }
      } catch {
        // Skip packets encrypted with another key
      }
    }

    return { downloadedPackets, downloadedMessages };
  }

  async function detectBuiltInRelay() {
    if (!fetchImpl || typeof window === 'undefined') return null;
    try {
      const resp = await fetchImpl('./api/health');
      if (!resp.ok) return null;
      const info = await resp.json();
      if (info && info.closedAimRelay) {
        return window.location.origin;
      }
    } catch {
      return null;
    }
    return null;
  }

  function destroy() {
    if (bc) {
      bc.close();
      bc = null;
    }
  }

  return {
    broadcastDelta,
    pullFromPrivateRelay,
    detectBuiltInRelay,
    destroy
  };
}
