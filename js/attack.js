// ============================================================
// /att -- an attack from the chat, for the "Post as" character.
//   1. pick the weapon (and grip / throw) when more than one is in hand
//   2. roll Multiple Attack (wiki "Multiple attacks") to get the attack count
//   3. each attack: a d100 against the crit and fumble numbers. Then the GM is
//      asked, privately, for the target's modified AV (they adjudicate cover,
//      advanced combat strategies, magic...). The GM's browser works out hit or
//      miss, and a critical's second roll (wiki "Critical Hits"), and sends back
//      only the outcome, so the players never see the AV.
//   4. on a hit, roll the damage: dice over the dividing die, plus the bonus,
//      with the critical's divider reduction and the divider table applied
// The steps are posted to the chat as whispers to the GM (you and the GM see
// them); the end result of each attack ("hits for 14 damage" / "whiffs") is
// posted for the whole group. If no GM answers, "Decide at the table" falls
// back to asking you Hit? yourself.
// ============================================================

let chatAttackDist = '';    // the last distance typed, offered again next time
// How a line reads in the weapon choice and on the card.
function attGripLabel(line) {
  return { 'One-Handed': 'melee, one-handed', 'Two-Handed': 'melee, two-handed', Throw: 'thrown', Missile: 'fired' }[line.grip] || line.grip;
}
let chatPromptResolve = null;

const ATT_ALWAYS_MISS = 93;  // d100 rolls of 93-100 always miss (wiki "Critical Hits")
const att_signed = n => (n < 0 ? '−' : '+') + Math.abs(n);

// ---------- small questions (shown only to you) ----------
// Buttons: [{ label, value }] -> the clicked value, or null if closed.
function chatPromptButtons(title, detail, buttons) {
  return new Promise(resolve => {
    if (chatPromptResolve) chatPromptResolve(null);
    chatPromptResolve = resolve;
    openModal(`
      <h3>${escapeHtml(title)}</h3>
      ${detail ? `<div style="margin-bottom:10px">${detail}</div>` : ''}
      <div class="modal-actions">${buttons.map((b, i) => `<button class="btn ${b.gold ? 'btn-gold' : 'btn-dim'}" onclick="chatPromptDone(${i})">${escapeHtml(b.label)}</button>`).join('')}</div>`);
    chatPromptButtons.buttons = buttons;
  });
}
function chatPromptDone(i) {
  const resolve = chatPromptResolve;
  chatPromptResolve = null;
  const b = chatPromptButtons.buttons && chatPromptButtons.buttons[i];
  closeModal();
  if (resolve) resolve(b ? b.value : null);
}
const attModalOpen = () => document.getElementById('modal-overlay').classList.contains('open');

// ---------- posting ----------
// One template card: rows are [label, text, rolls?]. Each [[...]] in a row's
// text is drawn from that row's rolls, in order (already rolled, so what is
// shown is what was rolled). Whispered to the GM.
async function chatAttackPost(title, rows) {
  const all = [['name', title, []]].concat(rows.map(r => [r[0], r[1], r[2] || []]));
  const inline = [].concat(...all.map(r => r[2]));
  const spans = DiceRoller.findInline(all.map(r => r[1]).join('\n'));
  if (spans.length !== inline.length) throw new Error('Attack card out of step with its rolls');
  const body = '&{template:default} ' + all.map(r => `{{${r[0]}=${r[1]}}}`).join(' ');
  const payload = { template: { name: 'default', rows: all.map(r => [r[0], r[1]]) }, inline, whisper: { characters: [], gm: true } };
  if (chatTalkToMyself) {
    const c = chatPostAsChar();
    chatLocalLine('message', body, { sender_name: c ? charDisplayName(c) : 'GM', payload: Object.assign({}, payload, { whisper: undefined }) });
    return true;
  }
  return chatInsertMessage({ kind: 'message', body, payload });
}

// The end result of an attack, which everyone in the group sees (an emote:
// "Name hits with the Longsword for 14 damage."); the steps above stay between
// you and the GM.
// payload: extra for the row, e.g. { att_crit: true } (the chat draws a cut)
// or { att_fumble: true } (a banana peel slides down the chat).
async function chatAttackPublic(text, payload) {
  if (chatTalkToMyself) { const c = chatPostAsChar(); chatLocalLine('emote', text, { sender_name: c ? charDisplayName(c) : 'GM', payload: payload || null }); return true; }
  return chatInsertMessage({ kind: 'emote', body: text, payload: payload || null });
}

// ---------- the attack ----------
function attStats(line) {
  if (line.missile) { const m = line.missile; return { hit: m.finalHit, crit: m.critChance, fumble: m.fumbleThreshold }; }
  return { hit: line.v.hit, crit: line.v.critChance, fumble: line.v.fumbleThreshold };
}

// The damage roll's pieces: the dice (with magic added before the divider),
// the dividing die's sides (0 = none) and the flat bonus after it.
function attDamageParts(it, line) {
  if (line.missile) {
    const m = line.missile, ammo = m.ammoItem;
    const dice = [it.damageDice, ammo && ammo.damageDice].map(x => String(x || '').trim()).filter(Boolean).join('+');
    return { dice, before: Math.round(parseFloat(m.magicDmgBefore) || 0), sides: parseFloat(it.dividingDie) || (ammo && parseFloat(ammo.dividingDie)) || 0, after: Math.round(parseFloat(m.dmgAfter) || 0) };
  }
  return { dice: String(it.damageDice || '').trim(), before: Math.round(parseFloat(line.v.dmgBeforeDivider) || 0), sides: parseFloat(it.dividingDie) || 0, after: Math.round(parseFloat(line.v.dmgBonus) || 0) };
}

// Colour for the result line, from the damage dealt and the dividing die that
// came up (eff = the die less any crit reduction; null with no dividing die).
// A damage word and/or a divider word, each picked at random from its list.
const ATT_FLAVOR = {
  huge:     ['thunderous', 'mammoth', 'volcanic', 'cataclysmic', 'earth-shaking', 'titanic', 'colossal', 'monstrous', 'catastrophic', 'tectonic', 'skull-splitting', 'apocalyptic', 'meteoric', 'legendary'],   // over 30
  strong:   ['exceptional', 'pounding', 'punishing', 'brutal', 'crushing', 'savage', 'devastating', 'hammering', 'bone-jarring', 'ferocious', 'mighty', 'merciless', 'heavy-handed', 'hefty'],           // over 20
  mediocre: ['mediocre', 'average', 'pedestrian', 'middling', 'ordinary', 'unremarkable', 'run-of-the-mill', 'so-so', 'workmanlike', 'passable', 'nothing special', 'humdrum', 'serviceable', 'modest'],  // under 10
  low:      ['sad', 'a nick', 'weak', 'weak sauce', 'pitiful', 'a scratch', 'feeble', 'a graze', 'puny', 'measly', 'paltry', 'a pinprick', 'anemic', 'limp', 'meager', 'trifling', 'underwhelming', 'barely a tickle'], // under 5
  wasted:   ['a wasted hit', 'a bad effort', 'poorly struck', 'a sloppy blow', 'badly placed', 'a glancing blow', 'wasted effort', 'a clumsy swing', 'badly angled', 'half-hearted', 'poor form', 'a lazy strike'],  // divider 5 or more
  skilled:  ['well struck', 'skillfully done', 'masterfully done', 'expertly placed', 'a clean strike', 'precisely landed', 'artfully delivered', 'textbook', 'flawlessly executed', 'beautifully struck', 'surgical', 'deftly delivered', 'with great finesse']  // divider under 2, crits included
};
const ATT_HIGH_DIVIDER = 5;
function attFlavor(total, eff) {
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const out = [];
  if (total > 30) out.push(pick(ATT_FLAVOR.huge));
  else if (total > 20) out.push(pick(ATT_FLAVOR.strong));
  else if (total < 5) out.push(pick(ATT_FLAVOR.low));
  else if (total < 10) out.push(pick(ATT_FLAVOR.mediocre));
  if (eff !== null && eff !== undefined) {
    if (eff < 2) out.push(pick(ATT_FLAVOR.skilled));
    else if (eff >= ATT_HIGH_DIVIDER) out.push(pick(ATT_FLAVOR.wasted));
  }
  return out;
}

// Rolls the damage. crit = null, or { reduction, dieSides } (see attCrit).
function attDamage(it, line, crit) {
  const p = attDamageParts(it, line);
  if (!p.dice) throw new Error(`${it.name || 'That weapon'} has no damage dice set.`);
  const rows = [];
  const top = DiceRoller.roll(p.before ? `${p.dice}${att_signed(p.before)}` : p.dice);
  rows.push(['Damage dice', `[[${top.expr}]]`, [top]]);
  let base = top.total;
  let note = '';
  let eff = null;
  if (p.sides) {
    const sides = crit && crit.dieSides ? crit.dieSides : p.sides;
    const die = DiceRoller.roll(`1d${sides}`);
    eff = die.total - (crit ? crit.reduction : 0);
    // the wiki's critical divider table: 2 = half, 1 = full, 0 = x2, -1 = x3 ...
    base = eff >= 1 ? top.total / eff : top.total * (2 - eff);
    const how = crit && crit.reduction
      ? ` − ${crit.reduction} = ${eff}${eff >= 1 ? ` → ÷${eff}` : ` → ×${2 - eff}`}`
      : (eff >= 1 ? ` → ÷${eff}` : '');
    rows.push(['Dividing die', `[[${die.expr}]]${sides !== p.sides ? ` (d${sides} after the crit)` : ''}${how}`, [die]]);
  } else if (crit) note = ' (no dividing die, so the crit adds nothing)';
  if (p.after) rows.push(['Bonus', att_signed(p.after)]);
  const raw = base + p.after;
  const total = Math.max(0, Math.round(raw));
  rows.push(['Damage', `**${total}**${Math.abs(raw - total) > 0.005 ? ` (${Math.round(raw * 100) / 100} before rounding)` : ''}${note}`]);
  return { rows, total, eff };
}

// The GM's side of an attack roll: given the request and the target's AV,
// is it a hit, and for a critical how did the second roll go (wiki "Critical
// Hits": −2 on the dividing die for a hit, one more per full 25 under).
function attGMResolve(rq, av) {
  const needed = Math.round(rq.hit + av);
  const hits = n => n <= needed && n < ATT_ALWAYS_MISS;
  if (!rq.crit) return { needed, hit: hits(rq.roll) };
  const second = DiceRoller.roll('1d100');
  const secondHit = hits(second.total);
  return { needed, hit: true, second, secondHit, reduction: secondHit ? 2 + Math.floor((needed - second.total) / 25) : 0 };
}

// A critical's second roll (from the GM's answer, or rolled here when the GM
// is leaving it to the table) and any rare-crit bonuses (wiki "Critical Hits").
function attCrit(first, stats, sides, gm) {
  const second = gm ? gm.second : DiceRoller.roll('1d100');
  const rows = [];
  let reduction = 0;
  if (gm) {
    reduction = gm.reduction;
    rows.push(['Second roll', `[[${second.expr}]] → ${gm.secondHit ? `hit: dividing die −${reduction}` : 'missed: no dividing die bonus'}`, [second]]);
  } else {
    rows.push(['Second roll', `[[${second.expr}]] — the GM says whether it hit, and by how much`, [second]]);
  }
  let dieSides;
  // Only for a crit chance of 7+: a first roll of 4 or less drops the dividing die
  if (first <= 4 && stats.crit >= 7 && sides) {
    dieSides = sides > 4 ? 4 : Math.max(1, sides - 1);
    rows.push(['Lucky crit', `Roll of ${first}: the dividing die drops to d${dieSides}`]);
  }
  if (first <= 1 && stats.crit >= 7) rows.push(['The chink', "Rolled 1: the target's armor protects only its minimum, (PR−10)÷6"]);
  return { rows, reduction, dieSides, second: second.total };
}

// Fallback when the GM leaves it to the table: the dividing-die reduction for
// a critical whose second roll the GM judges aloud.
async function attAskCritReduction(label, secondRoll) {
  const hit = await chatPromptButtons(`${label}: critical — second roll`,
    `Second to-hit roll: <b>${secondRoll}</b>. Ask the GM: did it hit?`,
    [{ label: 'It hit', value: true, gold: true }, { label: 'It missed', value: false }]);
  if (hit === null) return null;
  if (!hit) return { reduction: 0, text: 'The second roll missed: no dividing die bonus.' };
  const under = await chatAsk(`How many points under the needed roll did it land? (the GM tells you; 0 if not told) — ${label}`, null, '0');
  if (under === null) return null;
  const pts = Math.max(0, Math.floor(parseFloat(under) || 0));
  const reduction = 2 + Math.floor(pts / 25);
  return { reduction, text: `The second roll hit${pts ? `, ${pts} under` : ''}: dividing die −${reduction}.` };
}

// ---------- asking the GM for the AV ----------
// The attacker's browser posts a whispered request (payload.att_req); the GM's
// chat window shows a private prompt and answers with a whisper back to the
// attacker (payload.att_reply) that the chat never displays. The reply holds
// only the outcome, never the AV.
const chatAttPending = {};       // request id -> resolve(reply), on the attacker's side
const chatAttSeen = new Set();   // request ids already shown to this GM
const chatAttGMQueue = [];
let chatAttGMBusy = false;
let chatAttGMLastAV = '';
const chatAttGMPrompt = { resolve: null };   // the open GM prompt's resolver
let chatAttWatch = null;         // interval noticing a modal closed without an answer

// Resolves to the GM's outcome, { manual: true } (decide at the table) or
// null (cancel the attack).
async function attAskGM(rq) {
  if (chatTalkToMyself) return { manual: true };
  // The GM attacking (an NPC, or their own character) is also the one who knows
  // the AV: ask right here, with no request message to send and wait for.
  if (chatIsGM()) {
    const answer = await attGMPrompt(rq, true);
    if (!answer) return null;
    if (answer.manual) return { manual: true };
    return attGMOutcome(rq, answer.av);
  }
  const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random();
  const answered = new Promise(res => { chatAttPending[id] = res; });
  const body = `⚔ ${rq.who} rolled ${rq.roll} to hit (${rq.hit}) with the ${rq.weapon}${rq.crit ? ' — a critical' : ''}. Waiting for the GM's AV.`;
  const ok = await chatInsertMessage({ kind: 'message', body, payload: { att_req: Object.assign({ id }, rq), whisper: { characters: [], gm: true } } });
  if (!ok) { delete chatAttPending[id]; return null; }
  const choice = new Promise(res => {
    if (chatPromptResolve) chatPromptResolve(null);
    chatPromptResolve = null;
    openModal(`
      <h3>${escapeHtml(rq.label)}: waiting for the GM</h3>
      <div style="margin-bottom:10px">You rolled <b>${rq.roll}</b>. The GM is working out the target's AV and will be asked in their chat window.</div>
      <div class="modal-actions"><button class="btn btn-dim" onclick="chatAttWaitDone('cancel')">Cancel the attack</button><button class="btn btn-dim" onclick="chatAttWaitDone('manual')">Decide at the table instead</button></div>`);
    chatAttWaitDone.resolve = res;
    clearInterval(chatAttWatch);
    chatAttWatch = setInterval(() => { if (!attModalOpen()) { clearInterval(chatAttWatch); if (chatAttWaitDone.resolve === res) { chatAttWaitDone.resolve = null; res('cancel'); } } }, 400);
  });
  const r = await Promise.race([answered, choice]);
  delete chatAttPending[id];
  clearInterval(chatAttWatch);
  chatAttWaitDone.resolve = null;
  if (r && typeof r === 'object') { if (attModalOpen()) closeModal(); return r.manual ? { manual: true } : r; }
  return r === 'manual' ? { manual: true } : null;
}
function chatAttWaitDone(which) {
  const res = chatAttWaitDone.resolve;
  chatAttWaitDone.resolve = null;
  closeModal();
  if (res) res(which);
}

// Called for every chat row that arrives (and for your own posts).
function chatAttHandleIncoming(msg) {
  const p = msg && msg.payload;
  if (!p) return;
  if (p.att_reply) {
    const res = chatAttPending[p.att_reply.req];
    if (res) res(p.att_reply);
    return;
  }
  // Only the chat window prompts, so a GM with both windows open is asked once.
  if (p.att_req && CHAT_WINDOW && msg.group_id === chatGroupId && chatIsGM() && !chatAttSeen.has(p.att_req.id)) {
    chatAttSeen.add(p.att_req.id);
    chatAttGMQueue.push(msg);
    chatAttGMDrain();
  }
}
// Requests posted while the GM's chat window was closed (last 15 minutes).
function chatAttScanHistory() {
  const cutoff = Date.now() - 15 * 60 * 1000;
  for (const m of chatMessages) {
    const rq = m.payload && m.payload.att_req;
    if (!rq || chatAttSeen.has(rq.id) || new Date(m.created_at).getTime() < cutoff) continue;
    if (chatMessages.some(x => x.payload && x.payload.att_reply && x.payload.att_reply.req === rq.id)) continue;
    chatAttHandleIncoming(m);
  }
}

async function chatAttGMDrain() {
  if (chatAttGMBusy) return;
  chatAttGMBusy = true;
  try {
    while (chatAttGMQueue.length) await chatAttGMAnswer(chatAttGMQueue.shift());
  } finally {
    chatAttGMBusy = false;
  }
}

// The GM's AV popup. selfRun: the GM is the one attacking (an NPC), so the
// skip button reads differently. Resolves to { av }, { manual: true } or null.
async function attGMPrompt(rq, selfRun) {
  while (attModalOpen()) await new Promise(r => setTimeout(r, 500));   // don't cut in on another popup
  const answer = await new Promise(resolve => {
    chatAttGMPrompt.resolve = resolve;
    openModal(`
      <h3>⚔ ${escapeHtml(rq.who)} attacks — the target's AV</h3>
      <div style="margin-bottom:8px">${escapeHtml(rq.weapon)} · ${escapeHtml(rq.label)}<br>
        Rolled <b>${rq.roll}</b> to hit. To hit is <b>${rq.hit}</b> before the target's AV; crit on ${rq.critAt} or less.${rq.crit ? ' <b>A critical:</b> its second roll is made for you.' : ''}</div>
      <div class="form-group"><label>Target's AV with everything that applies${selfRun ? '' : ' (the players never see it)'}</label>
        <input id="att-gm-av" type="number" class="w-sm" value="${escapeHtml(chatAttGMLastAV)}" onkeydown="if(event.key==='Enter')chatAttGMDone('av')"></div>
      <div class="modal-actions"><button class="btn btn-dim" onclick="chatAttGMDone('manual')">${selfRun ? "Skip the AV: I'll say hit or miss" : 'Leave it to the table'}</button><button class="btn btn-gold" onclick="chatAttGMDone('av')">Resolve</button></div>`);
    const el = document.getElementById('att-gm-av');
    if (el) { el.focus(); el.select(); }
    clearInterval(chatAttWatch);
    chatAttWatch = setInterval(() => { if (!attModalOpen()) { clearInterval(chatAttWatch); if (chatAttGMPrompt.resolve === resolve) { chatAttGMPrompt.resolve = null; resolve(null); } } }, 400);
  });
  clearInterval(chatAttWatch);
  return answer;
}

// Hit or miss (and a critical's second roll) against the AV the GM gave; the
// GM also gets a private line saying how it worked out.
function attGMOutcome(rq, av) {
  chatAttGMLastAV = String(av);
  const res = attGMResolve(rq, av);
  chatLocalLine('system', `⚔ ${rq.who}: rolled ${rq.roll} against ${res.needed} (to hit ${rq.hit} + AV ${av}) — ${rq.crit ? `critical, second roll ${res.second.total} ${res.secondHit ? 'hit' : 'missed'}` : res.hit ? 'hit' : 'miss'}. Only you see this.`);
  return res.second ? { hit: true, second: res.second, secondHit: res.secondHit, reduction: res.reduction } : { hit: res.hit };
}

async function chatAttGMAnswer(msg) {
  const rq = msg.payload.att_req;
  const answer = await attGMPrompt(rq, false);
  if (!answer) return;   // closed without answering: the attacker can still decide at the table
  const payload = { att_reply: Object.assign({ req: rq.id }, answer.manual ? { manual: true } : attGMOutcome(rq, answer.av)) };
  // back to the attacker: their character, or (a temp character they play) the player themselves (schema_v34)
  payload.whisper = msg.character_id ? { characters: [msg.character_id], gm: false } : { characters: [], users: [msg.author_id], gm: false };
  await chatInsertMessage({ kind: 'message', body: '⚔ attack resolved', payload });
}
function chatAttGMDone(which) {
  const resolve = chatAttGMPrompt.resolve;
  chatAttGMPrompt.resolve = null;
  const el = document.getElementById('att-gm-av');
  const av = el ? parseFloat(el.value) : NaN;
  closeModal();
  if (resolve) resolve(which === 'manual' ? { manual: true } : { av: isNaN(av) ? 0 : av });
}

// ---------- /prot with no number ----------
// The "Post as" character's current protection (computeArmor: armor, the shield
// when one is in use, protection skill, weapons, magic, spells and parry),
// filled in for you to confirm or change, then the usual protection roll.
// A temp character takes it from its Bestiary entry; anyone else types it.
async function chatProtRun() {
  try {
    await chatProtFlow();
  } catch (e) {
    closeModal();
    chatShowStatus(e.message || String(e));
  }
}

async function chatProtFlow() {
  let who = '', value = '', detail = '', alt = null;
  let char = null;
  try { char = await attSheetFor(); } catch (e) { char = null; }   // no sheet is fine here
  if (char) {
    who = charDisplayName(char) || 'Character';
    const armor = computeArmor(char), cur = armor.current;
    value = Math.round(cur.totalPR);
    const parts = [['armor', armor.sumArmorPR], ['shield', armor.wield.shields ? armor.sumShieldPR : 0], ['protection skill', armor.protectionSkval / 5],
      ['weapons', armor.weaponProtection], ['other', armor.sumOtherPR], ['magic', cur.magicPR], ['spells', armor.spellMods.pr], ['parry', armor.parryPointsTotal]]
      .filter(p => Math.round(p[1] * 100) !== 0).map(p => `${p[0]} ${Math.round(p[1] * 100) / 100}`);
    detail = `${armor.wield.shields ? 'Shield in use' : 'No shield in use'}: ${parts.join(' + ') || 'nothing worn'}.`;
    if (armor.parryPointsTotal > 0) alt = Math.round(cur.totalPRvsRangedOrMagic);
  } else {
    const sel = document.getElementById('chat-post-as');
    const v = sel ? sel.value : '';
    if (v.startsWith(CHAT_AS_PREFIX) && (chatIsGM() || chatFindPostAsEntry(v.slice(CHAT_AS_PREFIX.length)))) {
      who = v.slice(CHAT_AS_PREFIX.length).trim();
      const foe = chatFindPostAsEntry(who);   // a foe in combat ("Goblin 2"), the group's Beastiary, or a temp character: its entry
      let e = foe && foe.entry;
      if (!e) {
        const { data } = await sb.from('bestiary_entries').select('name, protection, armor_name, shield_name').eq('group_id', chatGroupId).eq('name', who).limit(1);
        e = data && data[0];
      }
      if (e && e.protection !== null && e.protection !== undefined && e.protection !== '') {
        value = Math.round(parseFloat(e.protection) || 0);
        detail = `From ${who}'s Bestiary entry${e.armor_name ? ` (${e.armor_name}${e.shield_name ? ' and ' + e.shield_name : ''})` : ''}.`;
      } else detail = `${who} has no protection on file. Type it.`;
    } else {
      who = 'Protection';
      detail = 'No character picked under "Post as". Type the protection.';
    }
  }

  const pr = await new Promise(resolve => {
    chatProtPrompt.resolve = resolve;
    openModal(`
      <h3>${escapeHtml(who)} — protection roll</h3>
      <div style="margin-bottom:8px">${escapeHtml(detail)}</div>
      ${alt !== null ? `<div class="form-group"><label>Against</label><select id="prot-kind" class="w-full" onchange="document.getElementById('prot-pr').value=this.value">
        <option value="${value}">A melee attack (parry counts)</option><option value="${alt}">A missile or a spell (parry doesn't count)</option></select></div>` : ''}
      <div class="form-group"><label>Protection — is this right? Change it if not</label>
        <input id="prot-pr" type="number" class="w-sm" value="${value}" onkeydown="if(event.key==='Enter')chatProtDone(true)"></div>
      <div class="modal-actions"><button class="btn btn-dim" onclick="chatProtDone(false)">Cancel</button><button class="btn btn-gold" onclick="chatProtDone(true)">Roll protection</button></div>`);
    const el = document.getElementById('prot-pr');
    if (el) { el.focus(); el.select(); }
    clearInterval(chatAttWatch);
    chatAttWatch = setInterval(() => { if (!attModalOpen()) { clearInterval(chatAttWatch); if (chatProtPrompt.resolve === resolve) { chatProtPrompt.resolve = null; resolve(null); } } }, 400);
  });
  clearInterval(chatAttWatch);
  if (pr === null) return;

  const expr = CHAT_GAME_ROLLS.prot.build(String(pr));
  const r = DiceRoller.roll(expr);
  if (chatTalkToMyself) {
    const c = chatPostAsChar();
    chatLocalLine('roll', expr, { sender_name: c ? charDisplayName(c) : who, payload: { rolls: [r] } });
    return;
  }
  await chatInsertMessage({ kind: 'roll', body: expr, payload: { rolls: [r] } });
}
const chatProtPrompt = { resolve: null };
function chatProtDone(ok) {
  const resolve = chatProtPrompt.resolve;
  chatProtPrompt.resolve = null;
  const el = document.getElementById('prot-pr');
  const n = el ? parseFloat(el.value) : NaN;
  closeModal();
  if (resolve) resolve(ok && !isNaN(n) ? n : null);
}

async function chatAttackRun(throwIt) {
  try {
    await chatAttackFlow(throwIt);
  } catch (e) {
    closeModal();
    chatShowStatus(e.message || String(e));
  }
}

// The sheet to attack from: the "Post as" character, or for a GM posting as an
// NPC by name, that NPC's sheet. An NPC another account owns is read from the
// database (a GM can read every character in their group); it is a read-only copy.
async function attSheetFor() {
  const mine = chatPostAsChar();
  if (mine) return mine;
  const sel = document.getElementById('chat-post-as');
  const v = sel ? sel.value : '';
  if (!v.startsWith(CHAT_AS_PREFIX)) return null;
  const name = v.slice(CHAT_AS_PREFIX.length).trim();
  if (!chatIsGM()) return null;
  const row = chatRoster.find(r => (r.name || '').trim().toLowerCase() === name.toLowerCase());
  if (!row) {
    if (chatFindPostAsEntry(name)) return null;   // a foe or temp character: it attacks from its Beastiary entry (chatFoeAttackFlow)
    throw new Error(`${name} has no character sheet or stat block, so there is nothing for /att to attack from.`);
  }
  const { data, error } = await sb.from('characters').select('id, data').eq('id', row.id).single();
  if (error || !data || !data.data) throw new Error(`Couldn't read ${name}'s sheet${error ? ': ' + error.message : ''}.`);
  return data.data;
}

// throwIt: /att throw -- only throws are offered. Plain /att leaves out the
// throw of a weapon ticked "Throw only with /att throw" (item.throwOnlyByCommand).
async function chatAttackFlow(throwIt) {
  const char = await attSheetFor();
  if (!char) {
    const sel = document.getElementById('chat-post-as');
    const foe = sel && sel.value.startsWith(CHAT_AS_PREFIX) ? chatFindPostAsEntry(sel.value.slice(CHAT_AS_PREFIX.length)) : null;
    if (foe) {
      if (throwIt) throw new Error('/att throw is for a character sheet\'s weapons; a foe attacks with /att.');
      return chatFoeAttackFlow(foe);
    }
    throw new Error('/att attacks as a character with a sheet: pick one of your characters under "Post as", a temp character you play, or (as GM) an NPC or a foe.');
  }

  // 1. the weapon: everything in hand, one choice per grip / throw
  const options = [];
  for (const entry of combatWeaponEntries(char)) {
    const al = weaponAttackLines(char, entry);
    if (!al) continue;
    al.lines.filter(l => l.v || l.missile)
      .filter(l => throwIt ? l.grip === 'Throw' : !(l.grip === 'Throw' && al.it.throwOnlyByCommand))
      .forEach(line => options.push({ it: al.it, w: al.w, line, label: `${al.it.name || 'Weapon'} — ${attGripLabel(line)}` }));
  }
  if (!options.length && throwIt) throw new Error(`${char.name || 'That character'} has nothing in hand to throw. Tick In Use on a weapon that can be thrown (one with a Throw section on the Combat page).`);
  if (!options.length) throw new Error(`${char.name || 'That character'} has no weapon in use${combatWeaponEntries(char).some(e => e.it && e.it.throwOnlyByCommand) ? ' to strike with (to throw, use /att throw)' : ''}. Tick In Use on one of their carried weapons on the Inventory page.`);
  let pick = options[0];
  if (options.length > 1) {
    const i = await chatPromptButtons('Attack with which?', 'Weapons and grips in hand right now.', options.map((o, idx) => ({ label: o.label, value: idx })).concat([{ label: 'Cancel', value: null }]));
    if (i === null) return;
    pick = options[i];
  }
  const { it, w } = pick;
  let line = pick.line;
  // A bow, sling or crossbow shoots loaded ammunition, whose damage adds to the
  // weapon's: without it (or with the wrong kind) there is nothing to shoot.
  if (line.missile && weaponTakesAmmo(it)) {
    const am = line.missile.ammoItem;
    if (!am || am.type !== 'Ammunition') throw new Error(`${it.name || 'That weapon'} has no ammunition loaded. Set it in the weapon's Missile Fire on the Combat page.`);
    if (!ammoFitsWeapon(am, it)) throw new Error(`${am.name || 'That ammunition'} isn't made for the ${it.name || 'weapon'}.`);
  }
  // A shot or throw loses to-hit with distance (the weapon's range), so ask how
  // far; the sheet's Target Distance is left alone.
  let rangeRow = null;
  if (line.missile) {
    const dAnswer = await chatAsk(`Distance to the target (blank for 0) — ${pick.label}`, null, chatAttackDist !== '' ? chatAttackDist : String(it.targetDistance || ''));
    if (dAnswer === null) return;
    chatAttackDist = String(dAnswer).trim();
    const dist = Math.max(0, parseFloat(chatAttackDist) || 0);
    const w2 = computeWeapon(char, Object.assign({}, it, { targetDistance: dist }));
    if (!w2.missile) throw new Error(`${it.name || 'That weapon'} can't be shot or thrown.`);
    line = Object.assign({}, line, { missile: w2.missile });
    const m = w2.missile;
    if (m.effectiveRange > 0) rangeRow = ['Range', `${dist} of ${Math.round(m.effectiveRange)}: to hit × ${Math.round(m.rangeMod * 100) / 100}${m.rangeMod === 0 ? ' (out of range)' : ''}`];
  }
  const who = charDisplayName(char) || 'Attacker';
  const weaponName = (it.name || 'weapon').replace(/\s*\(spike\)$/i, ' spike');
  const skill = Math.round(w.multipleAttackSkval || 0);
  const noMulti = line.grip === 'Throw' ? 'a thrown weapon leaves the hand' : /crossbow/i.test(it.weaponClass || '') ? 'crossbows have to be spanned between shots' : '';
  return attRunSequence({ who, it, line, weaponName, rangeRow, skill, noMulti });
}

// Steps 2-4 of an attack, for anyone: a character's weapon line or a foe's
// attack (chatFoeAttackFlow builds the same `it` / `line` shapes).
//   o.skill: the Multiple Attack skill, o.noMulti: why there is no multiple attack
async function attRunSequence(o) {
  const { who, it, line, weaponName, rangeRow, skill, noMulti } = o;
  const stats = attStats(line);
  const toHit = Math.round(stats.hit);
  const critAt = Math.max(0, Math.floor(Math.round(stats.crit)));
  const fumbleAt = Math.min(100, Math.round(stats.fumble));

  // 2. Multiple Attack: a d100 at or under the skill gives 2 attacks, +1 per full 25 under
  let attacks = 1;
  const head = [['Weapon', `${it.name || 'Weapon'} — ${attGripLabel(line)}`]];
  if (rangeRow) head.push(rangeRow);
  head.push(['To hit', `${toHit} before the target's AV; crit ≤ ${critAt}, fumble ≥ ${fumbleAt}`]);
  if (noMulti) head.push(['Multiple Attack', `none (${noMulti}): 1 attack`]);
  else if (skill <= 0) head.push(['Multiple Attack', 'no skill: 1 attack']);
  else {
    const m = DiceRoller.roll('1d100');
    attacks = m.total <= skill ? 2 + Math.floor((skill - m.total) / 25) : 1;
    head.push(['Multiple Attack', `[[${m.expr}]] vs skill ${skill} → ${attacks} attack${attacks === 1 ? '' : 's'}`, [m]]);
  }
  if (!await chatAttackPost(`⚔ ${who} attacks`, head)) return;

  // 3. each attack, resolved in full
  for (let n = 1; n <= attacks; n++) {
    const label = attacks > 1 ? `Attack ${n} of ${attacks}` : 'Attack';
    const r = DiceRoller.roll(`1d100cs<${critAt}cf>${fumbleAt}`);
    const v = r.total;
    const fumble = v >= fumbleAt;
    const crit = !fumble && v <= critAt;
    const rows = [['Roll', `[[${r.expr}]]`, [r]]];

    if (fumble) {
      rows.push(['Fumble!', 'The attack misses and the attacks left in this sequence are lost. Reflex roll −25: made → next initiative +3; missed → slipped and fell, next initiative +3 and another d8+3.']);
      if (v >= 97) {
        const again = DiceRoller.roll(`1d100cf>${fumbleAt}`);
        rows.push(['Roll of 97+', `Rolls to hit again: [[${again.expr}]] — ${again.total >= fumbleAt ? 'fumbled again: hits themselves for full damage (or 50/50 with a PC fighting close by)' : 'the GM says if it hits (a miss throws the weapon)'}`, [again]]);
      }
      await chatAttackPost(`${label}: FUMBLE`, rows);
      await chatAttackPublic(`fumbles with the ${weaponName}!`, { att_fumble: true });
      return;
    }

    // the GM supplies the target's AV in private and gets back only the outcome
    const res = await attAskGM({ who, weapon: weaponName, label, roll: v, hit: toHit, critAt, crit });
    if (res === null) return;

    let hit, critInfo = null;
    const sides = attDamageParts(it, line).sides;
    if (!res.manual) {
      hit = res.hit;
      if (crit) critInfo = attCrit(v, { crit: Math.round(stats.crit) }, sides, res);
    } else if (crit) {
      // left to the table: the second roll is made here and the GM's verdict asked for
      hit = true;
      critInfo = attCrit(v, { crit: Math.round(stats.crit) }, sides, null);
      const judged = await attAskCritReduction(label, critInfo.second);
      if (judged === null) return;
      critInfo.reduction = judged.reduction;
      critInfo.rows.push(['Second roll result', judged.text]);
    } else {
      const answer = await chatPromptButtons(`${label}: Hit?`,
        chatIsGM() ? `Rolled <b>${v}</b> (to hit ${toHit} before the target's AV). Did it hit?` : `You rolled <b>${v}</b> (to hit ${toHit} before the target's AV). The GM knows the AV: did it hit?`,
        [{ label: 'Hit', value: 'y', gold: true }, { label: 'Miss', value: 'n' }, { label: 'Stop (target down)', value: 'stop' }]);
      if (answer === null) return;
      if (answer === 'stop') { await chatAttackPost(`${label}: stopped`, [['', 'The target is down; the rest of the sequence is lost.']]); return; }
      hit = answer === 'y';
    }
    if (crit) rows.push(['Critical!', 'A critical always hits, and gets a second to-hit roll.'], ...critInfo.rows);

    if (!hit) {
      rows.push(['Result', 'Miss']);
      await chatAttackPost(`${label}: miss`, rows);
      await chatAttackPublic(`whiffs with the ${weaponName}.`);
      continue;
    }

    // 4. damage
    const dmg = attDamage(it, line, critInfo ? { reduction: critInfo.reduction, dieSides: critInfo.dieSides } : null);
    rows.push(...dmg.rows);
    if (!await chatAttackPost(`${label}: ${crit ? 'critical hit' : 'hit'}`, rows)) return;
    const flavor = attFlavor(dmg.total, dmg.eff);
    await chatAttackPublic(`${crit ? 'critically hits' : 'hits'} with the ${weaponName} for ${dmg.total} damage${flavor.length ? ' — ' + flavor.join(', ') : ''}.`, crit ? { att_crit: true } : null);
  }
}

// ---------- a foe's attack ----------
// The GM attacks as a foe (Post as a foe in combat or in the group's Beastiary):
// the attack comes from its Beastiary entry and runs through the same steps as
// a character's. To-hit is the attack's own, else Bmod × Max HP; crit and
// fumble come from bestiaryCritFumble (the same numbers the Beastiary shows);
// the entry's Multi is used as its Multiple Attack skill.

// "d6+12" -> "1d6+12", so every term is NdM or a number.
function attFoeDice(expr) {
  return String(expr).replace(/\s+/g, '').split('+').filter(Boolean).map(t => /^[dD]\d+$/.test(t) ? '1' + t.toLowerCase() : t).join('+');
}
// An entry attack's damage: { dice, sides (the dividing die, 0 = none), after (flat after dividing) }, or null if unreadable.
//   - with a catalog weapon, damageDice is its dice and the dividing die comes from the weapon
//   - otherwise the wiki's "((2d4+11)/D6)+0" notation, or plain dice with no dividing die
function attFoeDamage(a) {
  const text = String(a.damageDice || '').trim();
  if (!text) return null;
  const def = a.weaponName ? WEAPONS.find(w => w.name === a.weaponName) : null;
  if (def && def.dividing_die && avgDiceExprValue(attFoeDice(text)) != null) return { dice: attFoeDice(text), sides: parseFloat(def.dividing_die) || 0, after: 0 };
  const m = text.match(/\(\(([^)]+)\)\s*\/\s*[dD](\d+)\)\s*\+?\s*(-?\d+(?:\.\d+)?)?/);
  if (m && avgDiceExprValue(attFoeDice(m[1])) != null) return { dice: attFoeDice(m[1]), sides: parseInt(m[2], 10), after: m[3] ? parseFloat(m[3]) : 0 };
  if (avgDiceExprValue(attFoeDice(text)) != null) return { dice: attFoeDice(text), sides: 0, after: 0 };
  return null;
}

async function chatFoeAttackFlow(foe) {
  const e = foe.entry;
  if (!e) throw new Error(`${foe.name} isn't linked to a Beastiary entry, so it has no attacks for /att.`);
  const attacks = (e.attacks || []).filter(a => a && (a.name || a.weaponName || a.damageDice));
  if (!attacks.length) throw new Error(`${foe.name} has no attacks in its Beastiary entry.`);
  let a = attacks[0];
  if (attacks.length > 1) {
    const i = await chatPromptButtons('Attack with which?', `${escapeHtml(foe.name)}'s attacks.`,
      attacks.map((x, idx) => ({ label: x.name || x.weaponName || `Attack ${idx + 1}`, value: idx })).concat([{ label: 'Cancel', value: null }]));
    if (i === null) return;
    a = attacks[i];
  }
  const label = a.name || a.weaponName || 'attack';
  let toHit = parseFloat(a.toHit);
  if (isNaN(toHit)) {
    const hp = parseFloat(foe.combatant && foe.combatant.max_hp) || parseFloat(e.max_hp) || parseFloat(e.avg_hp) || 0;
    toHit = Math.round((parseFloat(e.bmod) || 0) * hp);
  }
  if (!(toHit > 0)) throw new Error(`${foe.name}'s ${label} has no to-hit. Set it in its Beastiary entry.`);
  const dmg = attFoeDamage(a);
  if (!dmg) throw new Error(`Couldn't read the damage dice of ${foe.name}'s ${label} (“${a.damageDice || ''}”). Fix it in its Beastiary entry.`);
  const cf = bestiaryCritFumble(toHit, e.crit_bonus);
  const it = { name: label, damageDice: dmg.dice, dividingDie: dmg.sides };
  const line = { grip: a.weaponName ? 'weapon attack' : 'natural attack',
    v: { hit: toHit, critChance: cf.critChance, fumbleThreshold: cf.fumbleThreshold, dmgBeforeDivider: 0, dmgBonus: dmg.after } };
  return attRunSequence({ who: foe.name, it, line, weaponName: label, rangeRow: null, skill: Math.round(parseFloat(e.multi) || 0), noMulti: '' });
}

// ============================================================
// /init [n] -- roll initiative for the "Post as" character (or foe) and,
// when the group has an active combat, set it as that combatant's next
// segment on the Combat page.
//   The roll (wiki "Initiative", as the Combat page's Init Roll): d10 plus the
//   weapon's speed in melee, d8 plus its speed for a throw or missile fire,
//   plus n (penalties such as unsheathing +1, or a bonus), plus the combat's
//   current segment. Nothing in hand (or a foe): a plain d10.
// ============================================================
// /cast: the "Post as" character's prepared spell, through the usual Cast
// popup (loaded fresh, in case it was prepared in the main window just now).
let chatCastPending = null;
async function chatCastRun() {
  try {
    const char = chatPostAsChar();
    const appId = char && Object.keys(state.characters).find(k => state.characters[k] === char);
    if (!appId || !charRowIds[appId]) throw new Error('/cast casts the spell your "Post as" character has prepared: pick one of your characters.');
    await reloadCharacterFromDb(appId);
    await settlePreparedSpell(appId);   // its combat may have ended
    const fresh = state.characters[appId];
    if (!fresh.preparedSpell) throw new Error(`${charDisplayName(fresh) || 'That character'} has no spell prepared. During a combat, use Prepare on the Spells page.`);
    chatCastPending = { appId, name: fresh.preparedSpell.name };
    if (!castPreparedSpell(appId)) chatCastPending = null;
  } catch (e) {
    chatShowStatus(e.message || String(e));
  }
}
// After the points are spent on a /cast: "casts Fireball." for the group.
function chatCastAnnounce(spellName) {
  const pend = chatCastPending;
  chatCastPending = null;
  if (!pend || pend.name !== spellName || !document.getElementById('chat-post-as')) return;
  if (chatTalkToMyself) { const c = state.characters[pend.appId]; chatLocalLine('emote', `casts ${spellName}.`, { sender_name: c ? charDisplayName(c) : '' }); return; }
  chatInsertMessage({ kind: 'emote', body: `casts ${spellName}.`, payload: null });
}

async function chatInitRun(bonus) {
  try {
    await chatInitFlow(bonus);
  } catch (e) {
    closeModal();
    chatShowStatus(e.message || String(e));
  }
}
async function chatInitFlow(bonus) {
  const sel = document.getElementById('chat-post-as');
  const v = sel ? sel.value : '';
  let char = null;
  try { char = await attSheetFor(); } catch (e) { char = null; }   // a temp character has no sheet: a plain d10
  let who = '', charRowId = null, foe = null;
  if (char) {
    who = charDisplayName(char) || 'Character';
    const appId = Object.keys(state.characters).find(k => state.characters[k] === char);
    charRowId = appId ? charRowIds[appId] : null;
    if (!charRowId) { const r = chatRoster.find(x => (x.name || '').trim().toLowerCase() === who.trim().toLowerCase()); charRowId = r ? r.id : null; }
  } else if (v.startsWith(CHAT_AS_PREFIX)) {
    who = v.slice(CHAT_AS_PREFIX.length).trim();
    foe = chatFindPostAsEntry(who);
  } else throw new Error('/init rolls for the "Post as" character: pick one first.');

  // the die and speed: the weapon (and grip, throw or missile) it acts with
  let die = 10, speed = 0, what = '';
  if (char) {
    const options = [];
    for (const entry of combatWeaponEntries(char)) {
      const al = weaponAttackLines(char, entry);
      if (!al) continue;
      for (const line of al.lines) {
        if (line.v) options.push({ die: 10, speed: Math.round(line.v.speed || 0), label: `${al.it.name || 'Weapon'} — ${attGripLabel(line)} (d10+${Math.round(line.v.speed || 0)})` });
        else if (line.missile) options.push({ die: 8, speed: Math.round(line.missile.speed || 0), label: `${al.it.name || 'Weapon'} — ${attGripLabel(line)} (d8+${Math.round(line.missile.speed || 0)})` });
      }
    }
    let pick = options[0] || null;
    if (options.length > 1) {
      const i = await chatPromptButtons('Initiative with which?', 'Weapons and grips in hand right now.', options.map((o, idx) => ({ label: o.label, value: idx })).concat([{ label: 'Cancel', value: null }]));
      if (i === null) return;
      pick = options[i];
    }
    if (pick) { die = pick.die; speed = pick.speed; what = pick.label; }
  }

  // the combat it goes into, if the group has one going
  const { data: encs } = await sb.from('combat_encounters').select('id, current_segment').eq('group_id', chatGroupId).eq('status', 'active').order('updated_at', { ascending: false }).limit(1);
  const enc = (encs || [])[0] || null;
  const seg = enc ? Math.round((parseFloat(enc.current_segment) || 0) * 100) / 100 : 0;
  const n = parseInt(bonus) || 0;
  const expr = `1d${die}` + (speed ? `+${speed}[speed]` : '') + (n ? `${n < 0 ? '-' : '+'}${Math.abs(n)}[modifier]` : '') + (enc && seg ? `+${seg}[segment]` : '');
  const r = DiceRoller.roll(expr);
  if (chatTalkToMyself) {
    chatLocalLine('roll', expr, { sender_name: who, payload: { rolls: [r] } });
    return;   // only you see it: the Combat page is left alone
  }
  if (!await chatInsertMessage({ kind: 'roll', body: expr, payload: { rolls: [r] } })) return;
  if (!enc) return;

  // its combatant in that combat, and the action track to set
  let cc = null;
  if (charRowId) {
    const { data } = await sb.from('combat_combatants').select('id').eq('encounter_id', enc.id).eq('character_id', charRowId).limit(1);
    cc = (data || [])[0] || null;
  } else if (foe && foe.combatant && foe.combatant.encounter_id === enc.id) cc = foe.combatant;
  else {
    const { data } = await sb.from('combat_combatants').select('id, display_name').eq('encounter_id', enc.id);
    cc = (data || []).find(c => (c.display_name || '').trim().toLowerCase() === who.toLowerCase()) || null;
  }
  if (!cc) { chatShowStatus(`${who} isn't in the combat, so the Combat page wasn't changed.`); return; }
  const { data: tracks } = await sb.from('combat_action_tracks').select('*').eq('combatant_id', cc.id);
  // the track waiting for an initiative, else the first
  const track = (tracks || []).find(t => t.next_segment == null) || (tracks || [])[0];
  if (!track) { chatShowStatus(`${who} has no action track in the combat to set.`); return; }
  const patch = { next_segment: r.total };
  if ('tie_order' in track) patch.tie_order = null;   // a tie position only holds at its old segment
  const { error } = await sb.from('combat_action_tracks').update(patch).eq('id', track.id);
  chatShowStatus(error ? `The roll is posted, but the Combat page couldn't be updated: ${error.message}` : `${who} acts at segment ${r.total} on the Combat page.`);
  if (!error && typeof renderEncounterModule === 'function' && state.activeView === 'encounter' && typeof activeEncounterId !== 'undefined' && activeEncounterId === enc.id && !CHAT_WINDOW) renderEncounterModule();
}
