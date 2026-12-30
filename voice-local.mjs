// Local voice chat for the offline copy. The game page imports "/voice.js"
// and calls start(hooks, url, token). The offline server answers that path
// with this file instead of the live site's LiveKit bundle, so no outside
// voice server is needed: browsers talk directly to each other (WebRTC) and
// the local server only passes the connection details between them.
//
// It returns the same small set of functions the page uses:
//   mic() -> Promise<boolean>          ask for the microphone
//   talk(on) -> Promise<boolean>       hold to talk (unmute while true)
//   tick(mutedSet, volume)             set volumes; fills talking()
//   talking() -> Map(peer id -> level) who is speaking now, 0..1
//   names() -> [[id, name], ...]       players in voice chat
//   close()                            leave voice chat

const NEAR = 160; // full volume within 5 blocks (pixels)
const FAR = 768; // silent past 24 blocks (pixels)
const MAX_HEAR = 8;
const SPEAK_LEVEL = 0.06;

export async function start(opts, url, token) {
  const o = opts || {};
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let wsUrl;
  if (/^wss?:\/\//i.test(url || '')) wsUrl = url;
  else wsUrl = `${proto}//${location.host}${String(url || '/voice-ws').startsWith('/') ? '' : '/'}${url || '/voice-ws'}`;
  wsUrl += `${wsUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(token || '')}`;

  let closed = false;
  let myId = 0;
  let ws = null;
  let localStream = null;
  let micPromise = null;
  let muted = true;
  let audioCtx = null;
  const peers = new Map(); // id -> { pc, name, audio, stream, src, analyser, data, queue, transceiver, order }
  const heard = new Map();
  let order = 0;

  function audioContext() {
    if (closed) return null;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try {
        audioCtx = new AC();
      } catch {
        audioCtx = null;
      }
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function send(obj) {
    if (ws && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify(obj));
      } catch {}
    }
  }

  function signal(to, data) {
    send({ t: 'sig', to, data });
  }

  function attachAnalyser(p) {
    const ctx = audioContext();
    if (!ctx || !p.stream) return;
    try {
      if (!p.src) p.src = ctx.createMediaStreamSource(p.stream);
      if (!p.analyser) {
        p.analyser = ctx.createAnalyser();
        p.analyser.fftSize = 512;
        p.analyser.smoothingTimeConstant = 0.4;
        p.data = new Uint8Array(p.analyser.fftSize);
        p.src.connect(p.analyser);
      }
    } catch {}
  }

  function makePeer(id, name) {
    let p = peers.get(id);
    if (p) {
      if (name) p.name = name;
      return p;
    }
    const pc = new RTCPeerConnection({ iceServers: [] });
    p = {
      id: Number(id),
      name: name || String(id),
      pc,
      audio: null,
      stream: null,
      src: null,
      analyser: null,
      data: null,
      queue: [],
      transceiver: null,
      haveRemote: false,
      offerer: myId > 0 && myId < Number(id),
      makingOffer: false,
      wantOffer: false,
      wantNeedOffer: false,
      chain: Promise.resolve(),
      order: order++,
    };
    peers.set(p.id, p);
    pc.onicecandidate = (ev) => {
      if (ev.candidate) signal(p.id, { ice: ev.candidate.toJSON() });
    };
    pc.ontrack = (ev) => {
      const stream = ev.streams && ev.streams[0] ? ev.streams[0] : new MediaStream([ev.track]);
      p.stream = stream;
      if (!p.audio) {
        const el = document.createElement('audio');
        el.autoplay = true;
        el.hidden = true;
        el.dataset.voicePeer = String(p.id);
        document.body.appendChild(el);
        p.audio = el;
      }
      p.audio.srcObject = stream;
      p.audio.volume = 0.9;
      p.audio.play().catch(() => {});
      attachAnalyser(p);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        try {
          pc.restartIce();
        } catch {}
      }
    };
    return p;
  }

  async function flushIce(p) {
    while (p.queue.length) {
      const c = p.queue.shift();
      try {
        await p.pc.addIceCandidate(c);
      } catch {}
    }
  }

  // All SDP and ICE work for one peer runs in order, so an offer, an answer
  // and a microphone arriving at the same time cannot interleave.
  function runPeer(p, fn) {
    p.chain = p.chain.then(fn, fn).catch(() => {});
    return p.chain;
  }

  function liveTrack() {
    if (!localStream) return null;
    return localStream.getAudioTracks().find((t) => t.readyState === 'live') || null;
  }

  function audioTransceiver(p) {
    const trs = p.pc.getTransceivers();
    return (
      trs.find((t) => t.mid !== null && t.receiver && t.receiver.track && t.receiver.track.kind === 'audio') ||
      trs.find((t) => t.receiver && t.receiver.track && t.receiver.track.kind === 'audio') ||
      null
    );
  }

  async function useTransceiver(p, tr) {
    if (!tr) return null;
    p.transceiver = tr;
    try {
      tr.direction = 'sendrecv';
    } catch {}
    const track = liveTrack();
    if (track) {
      try {
        await tr.sender.replaceTrack(track);
      } catch {}
    }
    return tr;
  }

  // Only the lower-id peer makes offers for a pair. The other side asks for a
  // new offer when its microphone arrives later, so offers never collide and
  // both sides can send and receive audio.
  async function offerNow(p) {
    if (closed || p.pc.signalingState === 'closed') return;
    if (p.pc.signalingState !== 'stable') {
      p.wantOffer = true;
      return;
    }
    p.makingOffer = true;
    try {
      let tr = p.transceiver || audioTransceiver(p);
      if (!tr) tr = p.pc.addTransceiver('audio', { direction: 'sendrecv' });
      await useTransceiver(p, tr);
      const offer = await p.pc.createOffer();
      await p.pc.setLocalDescription(offer);
      signal(p.id, { sdp: p.pc.localDescription });
    } catch {
    } finally {
      p.makingOffer = false;
      if (p.wantOffer && !closed) {
        p.wantOffer = false;
        if (p.offerer) setTimeout(() => makeOffer(p), 0);
      }
    }
  }

  function makeOffer(p) {
    return runPeer(p, () => offerNow(p));
  }

  async function handleSignal(p, data) {
    if (data.needOffer) {
      if (p.offerer) makeOffer(p);
      return;
    }
    if (data.sdp && data.sdp.type === 'offer') {
      if (p.offerer) return;
      try {
        await p.pc.setRemoteDescription(data.sdp);
        p.haveRemote = true;
        await flushIce(p);
        const tr = audioTransceiver(p);
        if (tr) await useTransceiver(p, tr);
        const hadTrack = !!(tr && tr.sender && tr.sender.track && tr.sender.track.readyState === 'live');
        const answer = await p.pc.createAnswer();
        await p.pc.setLocalDescription(answer);
        signal(p.id, { sdp: p.pc.localDescription });
        // If the microphone arrived while the answer was being built, ask the
        // offerer for a new offer so the track gets into the SDP.
        if (!hadTrack && liveTrack()) {
          const nowTr = p.transceiver || audioTransceiver(p);
          if (nowTr) await useTransceiver(p, nowTr);
          signal(p.id, { needOffer: true });
        } else if (p.wantNeedOffer && liveTrack()) {
          p.wantNeedOffer = false;
          signal(p.id, { needOffer: true });
        }
      } catch {}
      return;
    }
    if (data.sdp && data.sdp.type === 'answer') {
      if (!p.offerer) return;
      try {
        if (p.pc.signalingState === 'have-local-offer') {
          await p.pc.setRemoteDescription(data.sdp);
          p.haveRemote = true;
          await flushIce(p);
          const tr = audioTransceiver(p);
          if (tr) await useTransceiver(p, tr);
        }
      } catch {}
      if (p.wantOffer) {
        p.wantOffer = false;
        makeOffer(p);
      }
      return;
    }
    if (data.ice) {
      if (p.haveRemote) {
        try {
          await p.pc.addIceCandidate(data.ice);
        } catch {}
      } else {
        p.queue.push(data.ice);
      }
    }
  }

  function onSignal(from, data) {
    const id = Number(from);
    if (!id || id === myId || !data) return;
    let p = peers.get(id);
    if (!p) p = makePeer(id, null);
    return runPeer(p, () => handleSignal(p, data));
  }

  function addPeer(id, name, initiate) {
    const p = makePeer(id, name);
    if (initiate && p.offerer && !p.haveRemote && p.pc.signalingState === 'stable') makeOffer(p);
    return p;
  }

  function dropPeer(id) {
    const p = peers.get(Number(id));
    if (!p) return;
    peers.delete(p.id);
    try {
      p.pc.onicecandidate = null;
      p.pc.ontrack = null;
      p.pc.close();
    } catch {}
    if (p.audio) {
      try {
        p.audio.srcObject = null;
        p.audio.remove();
      } catch {}
    }
    if (p.src) {
      try {
        p.src.disconnect();
      } catch {}
    }
    heard.delete(p.id);
  }

  function onServerMessage(ev) {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'hello') {
      myId = Number(msg.id) || 0;
      // addPeer makes the single offer for each lower-id peer (and again with
      // fresh tracks when we already had a microphone).
      for (const [id, name] of msg.peers || []) addPeer(Number(id), name, !msg.rejoin);
      if (o.steady) o.steady(true);
      return;
    }
    if (msg.t === 'join') {
      if (Number(msg.id) !== myId) addPeer(Number(msg.id), msg.name, true);
      return;
    }
    if (msg.t === 'leave') {
      dropPeer(msg.id);
      return;
    }
    if (msg.t === 'sig') onSignal(msg.from, msg.data);
  }

  // Connect to the local voice relay.
  await new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      done();
      if (o.lost) o.lost('connect');
      return;
    }
    ws.onopen = () => done();
    ws.onmessage = onServerMessage;
    ws.onerror = () => done();
    ws.onclose = () => {
      done();
      if (closed) return;
      if (o.steady) o.steady(false);
      if (o.lost) o.lost('disconnected');
    };
    setTimeout(done, 4000);
  });

  async function mic() {
    if (closed) return false;
    if (localStream && localStream.getAudioTracks().some((t) => t.readyState === 'live')) return true;
    if (micPromise) return micPromise;
    micPromise = (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (closed) {
          for (const t of stream.getTracks()) t.stop();
          return false;
        }
        localStream = stream;
        const track = stream.getAudioTracks()[0];
        if (track) track.enabled = !muted;
        audioContext();
        for (const p of peers.values()) {
          try {
            await runPeer(p, async () => {
              if (p.pc.signalingState === 'closed') return;
              const tr = p.transceiver || audioTransceiver(p);
              if (tr) await useTransceiver(p, tr);
              if (!p.haveRemote) return;
              if (p.offerer) {
                makeOffer(p);
              } else if (p.pc.signalingState === 'stable') {
                signal(p.id, { needOffer: true });
              } else {
                p.wantNeedOffer = true;
              }
            });
          } catch {}
        }
        return true;
      } catch {
        return false;
      } finally {
        micPromise = null;
      }
    })();
    return micPromise;
  }

  async function talk(on) {
    if (closed) return false;
    if (on && !(await mic())) return false;
    muted = !on;
    if (localStream) for (const t of localStream.getAudioTracks()) t.enabled = !!on;
    return true;
  }

  function gainFor(id) {
    try {
      const me = o.me ? o.me() : null;
      const other = o.where ? o.where(id) : null;
      if (!me || !other) return 0;
      const d = Math.hypot(other[0] - me[0], other[1] - me[1]);
      if (d <= NEAR) return 1;
      if (d >= FAR) return 0;
      return (1 - (d - NEAR) / (FAR - NEAR)) ** 1.6;
    } catch {
      return 1;
    }
  }

  function tick(mutedSet, volume) {
    heard.clear();
    const vol = Math.max(0, Math.min(1, Number(volume)));
    const mutedIds = mutedSet || new Set();
    let live = 0;
    for (const p of peers.values()) {
      const mute = mutedIds.has(p.id);
      const gain = mute ? 0 : gainFor(p.id);
      if (p.audio) p.audio.volume = Math.max(0, Math.min(1, vol * gain));
      if (mute || gain <= 0 || !p.analyser || !p.data) continue;
      if (live >= MAX_HEAR + 4) continue;
      live++;
      try {
        p.analyser.getByteTimeDomainData(p.data);
        let sum = 0;
        for (let i = 0; i < p.data.length; i++) {
          const v = (p.data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / p.data.length);
        const level = Math.min(1, rms * 3.5);
        if (level >= SPEAK_LEVEL) heard.set(p.id, level);
      } catch {}
    }
  }

  function talking() {
    return heard;
  }

  function names() {
    const out = [];
    for (const p of peers.values()) out.push([p.id, p.name]);
    return out;
  }

  function close() {
    if (closed) return;
    closed = true;
    try {
      if (ws) ws.close();
    } catch {}
    ws = null;
    for (const id of [...peers.keys()]) dropPeer(id);
    if (localStream) {
      try {
        for (const t of localStream.getTracks()) t.stop();
      } catch {}
    }
    localStream = null;
    if (audioCtx) {
      try {
        audioCtx.close();
      } catch {}
      audioCtx = null;
    }
    heard.clear();
  }

  return { mic, talk, tick, talking, names, close };
}
