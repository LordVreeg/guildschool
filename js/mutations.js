// ============================================================
// MUTATIONS
// ============================================================
function selectChar(id) {
  state.activeChar = id || null;
  // remembered so a refresh comes back to this character, not the last one saved
  try { if (state.activeChar) localStorage.setItem('gs_active_char', state.activeChar); else localStorage.removeItem('gs_active_char'); } catch (e) {}
  state.activeSkillId = null;
  state.activeView = 'overview';
  renderApp();
  updateChatMenuBadge();   // the unread count is for this character's group
}

// Overview layout, saved with the character: collapse a section, or move it
// one place among the sections currently shown.
function toggleOverviewSection(key) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const layout = char.overviewLayout || (char.overviewLayout = {});
  const collapsed = layout.collapsed || (layout.collapsed = {});
  if (collapsed[key]) delete collapsed[key]; else collapsed[key] = true;
  saveState();
  renderOverview();
}
function moveOverviewSection(key, dir) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const keys = [...document.querySelectorAll('#main [data-section]')].map(el => el.dataset.section);
  const i = keys.indexOf(key), j = i + dir;
  if (i < 0 || j < 0 || j >= keys.length) return;
  [keys[i], keys[j]] = [keys[j], keys[i]];
  const layout = char.overviewLayout || (char.overviewLayout = {});
  // Keep the places of sections not shown right now (e.g. a skill type the
  // character no longer has) after the ones that are.
  layout.order = keys.concat((layout.order || []).filter(k => !keys.includes(k)));
  saveState();
  renderOverview();
}

function updateCCBonus(ccName, value) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  if (!char.ccBonuses) char.ccBonuses = {};
  char.ccBonuses[ccName] = parseFloat(value) || 0;
  saveState();
  renderGeneralModule();
}

async function setAllCCBonus() {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const val = await appPrompt('Set this bonus on all 5 Circumstance Checks (e.g. a Luckstone):');
  if (val === null || val.trim() === '') return;
  const num = parseFloat(val) || 0;
  char.ccBonuses = { reflex: num, fortitude: num, will: num, surprise: num, social: num };
  saveState();
  renderGeneralModule();
}

function updateChar(field, value) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  char[field] = value;
  if (field === 'guild' && value) {
    // Starting skills are granted before the player has picked a guild (see
    // createChar), so they're tagged with guildName: ''. Once the primary
    // Guild/School is picked, backfill those still-unassigned skills to it
    // rather than leaving them permanently un-guilded. Skills already tagged
    // to a specific guild (e.g. via a secondary/tertiary guild) are left
    // alone.
    for (const si of (char.skills || [])) {
      if (!si.guildName) si.guildName = value;
    }
  }
  saveState();
  renderCharSelect();
}

// The Add/Edit Item popup edits itemDraft; the inventory only changes when
// it is confirmed (see openAddItemModal / openEditItemModal in modals.js).
// editingItemIdx is the item being edited, or null when adding a new one.
let itemDraft = null;
let editingItemIdx = null;
// Which dropdowns have been chosen, by step key (see itemPickSteps): a catalog
// name, or ITEM_PICK_CUSTOM. A missing key means it still reads "— select —".
let itemPicks = {};
// "Add next item": after Add, keep the popup open with a fresh item.
let addNextItem = false;
const ITEM_PICK_CUSTOM = '__custom__';

// The popup's dropdowns for a draft, in order: Type, then the type's class
// and/or catalog pickers. key is the draft field a class step sets; apply
// fills the draft from a catalog pick; custom adds "— custom —" at the bottom.
// picks: the choices made so far (itemPicks, unless another set is being built).
function itemPickSteps(d, picks = itemPicks) {
  const steps = [{ key: 'type', label: 'Type', options: ITEM_TYPES, labelOf: itemTypeLabel }];
  if (d.type === 'Weapon') {
    steps.push({ key: 'weaponClass', label: 'Weapon Class', options: WEAPON_CLASSES, custom: true });
    if (d.weaponClass) {
      const cats = weaponCategoriesForClass(d.weaponClass);
      const models = cats.length ? weaponModelsForClass(d.weaponClass, cats) : [];
      steps.push({ key: 'weaponModel', label: 'Model', options: sortCatalogNames(models.map(m => m.name)), labelOf: catalogNameLabel, custom: true, apply: applyWeaponModel });
    }
  } else if (d.type === 'Armor') {
    steps.push({ key: 'armorType', label: 'Armor Type', options: ARMOR.map(a => a.name), custom: true, apply: applyArmorType });
  } else if (d.type === 'Shield') {
    steps.push({ key: 'shieldType', label: 'Shield Type', options: SHIELDS.map(s => s.name), custom: true, apply: applyShieldType });
  } else if (d.type === 'Coin') {
    steps.push({ key: 'coin', label: 'Coin', options: COINAGE.map(c => `${c.name} (${c.metal})`), apply: applyCoinType });
  } else if (d.type === 'Ammunition') {
    steps.push({ key: 'ammoBase', label: 'Ammunition', options: AMMUNITION.map(a => a.name), custom: true, apply: applyAmmoType });
    // custom ammunition must say what fires it (see ammoFitsWeapon): one of
    // the weapon categories or weapons the catalog's ammunition names
    if ((picks || {}).ammoBase === ITEM_PICK_CUSTOM) {
      steps.push({ key: 'compatibleWith', label: 'Fires From', options: ammoLaunchers() });
    }
  } else if (d.type === 'Item') {
    steps.push({ key: 'itemClass', label: 'Item Class', options: [...new Set(BASIC_ITEMS.map(b => b.class))].sort(), custom: true });
    if (d.itemClass) {
      steps.push({ key: 'basicItemName', label: 'Item', options: sortCatalogNames(BASIC_ITEMS.filter(b => b.class === d.itemClass).map(b => b.name)), labelOf: catalogNameLabel, custom: true, apply: applyBasicItem });
    }
  } else if (d.type === 'Magic Item') {
    steps.push({ key: 'magicItemClass', label: 'Magic Item Class', options: MAGIC_ITEM_CLASSES, custom: true });
  }
  return steps;
}

// Catalog names come from the wiki in mixed case ("horn, signal", "Heavy
// Composite bow"). The Model / Item dropdowns show them in title case (small
// words like "of" and "in" stay lower case, mid-word capitals like
// "CrankShaft" stay) and in alphabetical order. The saved pick keeps the
// catalog's spelling, so it still matches the catalog.
const CATALOG_SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'per', 'the', 'to', 'with']);
function catalogNameLabel(name) {
  let first = true;
  return String(name || '').trim().replace(/\s+/g, ' ').replace(/[A-Za-z][^\s,()/]*/g, w => {
    const keep = !first && CATALOG_SMALL_WORDS.has(w.toLowerCase());
    first = false;
    return keep ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1);
  });
}
function sortCatalogNames(names) {
  return [...names].sort((a, b) => catalogNameLabel(a).localeCompare(catalogNameLabel(b), undefined, { sensitivity: 'base' }));
}

// For editing: read back which dropdowns an existing item has chosen. A
// catalog pick or class that isn't in the list (custom, left blank, or renamed since) reads as
// "— custom —", so an item typed by hand can still be edited.
function itemPicksFromItem(item) {
  const picks = {};
  const d = { type: item.type };
  for (let i = 0; ; i++) {
    const steps = itemPickSteps(d, picks);
    if (i >= steps.length) break;
    const s = steps[i];
    let v = s.key === 'coin' ? (COINAGE.find(c => c.name === item.name) ? s.options[COINAGE.findIndex(c => c.name === item.name)] : undefined) : item[s.key];
    if (!s.options.includes(v)) v = s.custom ? ITEM_PICK_CUSTOM : undefined;
    if (v === undefined) break;
    picks[s.key] = v;
    if (!s.apply && s.key !== 'type') { if (v !== ITEM_PICK_CUSTOM) d[s.key] = v; }
    if (s.key === 'type') d.type = v;
  }
  return picks;
}

// Every dropdown has a real choice, so the rest of the item can be filled in.
function itemPicksComplete(d) {
  return itemPickSteps(d).every(s => itemPicks[s.key] !== undefined);
}

// Changing any dropdown starts the item over: it keeps the choices above that
// dropdown, clears everything below it and the catalog fields, then refills
// them from the catalog pick. Notes, magic modifiers and spells are kept,
// and so is the name when editing an item.
function setItemPick(key, value) {
  if (!itemDraft) return;
  const keys = itemPickSteps(itemDraft).map(s => s.key);
  const idx = keys.indexOf(key);
  const picks = {};
  for (const k of keys.slice(0, idx)) if (itemPicks[k] !== undefined) picks[k] = itemPicks[k];
  if (value !== '') picks[key] = value;
  itemPicks = picks;
  const d = { type: picks.type || '', name: '', qty: 1, weight: 0, worth: '', notes: '', location: '', masterwork: false };
  for (let i = 1; ; i++) {
    const steps = itemPickSteps(d);
    if (i >= steps.length) break;
    const s = steps[i], v = picks[s.key];
    if (v === undefined) break;
    if (s.apply) {
      if (v !== ITEM_PICK_CUSTOM) {
        s.apply(d, v);
        if (!String(d.name || '').trim()) d.name = v;
        if (s.labelOf && d.name === v) d.name = s.labelOf(v); // the new item's name as the dropdown shows it
      }
    } else if (v !== ITEM_PICK_CUSTOM) d[s.key] = v;
  }
  if (d.type === 'Spell Book') d.weight = SPELL_BOOK_WEIGHT;
  // What the player wrote stays: notes, masterwork, magic modifiers and
  // spells. (Saving drops spells and modifiers the new type can't have.)
  const old = itemDraft;
  // When editing, the item's name stays too (a new item takes the catalog's).
  if (editingItemIdx !== null && String(old.name || '').trim()) d.name = old.name;
  if (String(old.notes || '').trim()) d.notes = old.notes;
  for (const f of ['itemNo', 'omniEyed', 'groupContainer', 'gmMade', 'gmBy', 'gmGroupId', 'veiled']) if (old[f] !== undefined) d[f] = old[f];
  if (old.throwOnlyByCommand && d.type === 'Weapon') d.throwOnlyByCommand = true;
  if (old.masterwork && ['Weapon', 'Armor', 'Shield', 'Ammunition'].includes(d.type)) d.masterwork = true;
  if ((old.spells || []).length) d.spells = old.spells;
  for (const f of [...MAGIC_MOD_FIELDS.defense, ...MAGIC_MOD_FIELDS.offense, 'magicVoid', 'magicVoidStacks', 'voidActive', '_mod_offense', '_mod_defense', '_mod_void']) {
    if (old[f] !== undefined && old[f] !== '' && d[f] === undefined) d[f] = old[f];
  }
  itemDraft = d;
  renderAddItemModal();
}

function setAddItemField(field, value) {
  if (!itemDraft) return;
  itemDraft[field] = value;
  if (document.getElementById('ai-add')) refreshItemRequired();
}

// The item popup's required fields (marked * and outlined in red while
// empty; Add / Save stays off until they're all filled): every dropdown, the
// name, a potion's uses, an item number on the GM Inventory's magic items,
// weapons, armor and shields, and a weight on every item a GM makes.
function itemNumberRequired(d) {
  return !!itemPopupTarget && itemPopupTarget.place === 'gm' && itemNeedsNumber(d);
}
function itemWeightRequired(d) {
  if (!d || d.type === 'Spell Book') return false;
  return !!d.gmMade || (!!itemPopupTarget && !itemPopupTarget.rowId && popupMakerIsGM(itemPopupTarget));
}
function itemMissingFields(d) {
  const miss = [];
  if (!d) return miss;
  for (const s of itemPickSteps(d)) if (itemPicks[s.key] === undefined) miss.push('pick:' + s.key);
  if (!String(d.name || '').trim()) miss.push('name');
  if (itemNumberRequired(d) && !String(d.itemNo || '').trim()) miss.push('itemNo');
  if (itemWeightRequired(d) && !(parseFloat(d.weight) > 0)) miss.push('weight');
  if (itemSpellRule(d) === 'potion' && !(parseInt(d.potionUses === undefined ? potionUses(d) : d.potionUses) >= 1)) miss.push('potionUses');
  return miss;
}
// Outlines what's still empty and turns Add / Save on once nothing is.
function refreshItemRequired() {
  const missing = itemMissingFields(itemDraft);
  document.querySelectorAll('#modal-box [data-req]').forEach(el => el.classList.toggle('req-missing', missing.includes(el.dataset.req)));
  const btn = document.getElementById('ai-add');
  if (btn) btn.disabled = missing.length > 0;
}

function confirmAddItem() {
  const char = state.characters[state.activeChar];
  const d = itemDraft;
  if ((!char && !itemPopupTarget) || !d || !itemPicksComplete(d)) return;
  d.name = String(d.name || '').trim();
  d.itemNo = String(d.itemNo || '').trim();
  if (!d.itemNo) delete d.itemNo;
  // the GM's item number and weight can't be changed by anyone else
  const original = itemPopupTarget
    ? (itemPopupTarget.rowId ? ((groupItemsCache.find(r => r.id === itemPopupTarget.rowId) || {}).item) : null)
    : (editingItemIdx !== null ? (char.items || [])[editingItemIdx] : null);
  if (original && !canEditGmFields(original)) { d.weight = original.weight; if (original.itemNo) d.itemNo = original.itemNo; else delete d.itemNo; d.omniEyed = original.omniEyed; }
  const byGM = original ? !!original.gmMade : popupMakerIsGM(itemPopupTarget);
  const problem = !d.name ? 'Give the item a name.'
    : itemNumberRequired(d) && !d.itemNo ? 'Give the item an item number: magic items, weapons, armor and shields in the GM Inventory need one.'
    : byGM && d.type !== 'Spell Book' && !(parseFloat(d.weight) > 0) ? 'Give the item a weight: every item the GM makes needs one.'
    : itemPopupTarget && d.type === 'Spell Book' ? "A spell book can't go into the group's inventory."
    : finishItemSpellsAndMods(d);
  if (problem) {
    const err = document.getElementById('ai-error');
    err.textContent = problem;
    err.style.display = 'block';
    return;
  }
  // a new item a GM makes is the GM's; its magic is hidden until Omni Eyed is ticked
  if (!original && byGM) { d.gmMade = true; d.gmBy = currentUser.id; if (itemPopupTarget.groupId) d.gmGroupId = itemPopupTarget.groupId; }
  settleItemVeil(d);
  if (itemPopupTarget) { saveGroupItemFromPopup(d); return; }
  if (!char.items) char.items = [];
  const editing = editingItemIdx !== null && char.items[editingItemIdx];
  if (d.type === 'Spell Book') { d.bookId = (editing && editing.bookId) || d.bookId || newBookId(); d.weight = SPELL_BOOK_WEIGHT; } else delete d.bookId;
  if (editing) char.items[editingItemIdx] = d;
  else char.items.push(d);
  itemDraft = null;
  editingItemIdx = null;
  saveState();
  renderInventoryModule();
  if (!editing && addNextItem) { openAddItemModal({ keepAddNext: true, justAdded: d.name }); return; }
  closeModal();
}

// "Quick Add" on the Inventory page: a grid for the odd things a character
// arrives with (a strange wine bottle, a box of cookies) that aren't in the
// catalog. Each filled row becomes a custom Item (no catalog class or name),
// so it lands under Items, Custom and can still be edited with the pencil.
let quickItems = [];
let quickLocation = '';
function newQuickRow() { return { name: '', qty: 1, weight: '', worth: '', notes: '' }; }
function setQuickField(i, field, value) { if (quickItems[i]) quickItems[i][field] = value; }
function addQuickRow() { quickItems.push(newQuickRow()); renderQuickAddModal(); }
function removeQuickRow(i) { quickItems.splice(i, 1); if (!quickItems.length) quickItems.push(newQuickRow()); renderQuickAddModal(); }
function confirmQuickAdd() {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const rows = quickItems.filter(r => String(r.name || '').trim());
  const err = document.getElementById('qa-error');
  if (!rows.length) { err.textContent = 'Type a name on at least one row.'; err.style.display = 'block'; return; }
  if (!char.items) char.items = [];
  for (const r of rows) {
    char.items.push({
      type: 'Item', name: String(r.name).trim(),
      qty: Math.max(1, parseInt(r.qty) || 1),
      weight: parseFloat(r.weight) || 0,
      worth: r.worth === '' || r.worth === undefined ? '' : (parseFloat(r.worth) || 0),
      notes: String(r.notes || '').trim(),
      location: quickLocation, masterwork: false,
    });
  }
  saveToItemLibrary(rows); // in the background; the inventory doesn't wait for it
  quickItems = [];
  saveState();
  renderInventoryModule();
  closeModal();
}

// The shared item library (schema_v30): everything typed into Quick Add is
// kept there, so anyone can pick it again and it fills in weight, worth and
// notes. If the table isn't set up yet, Quick Add still works without it.
let itemLibrary = [];
let itemLibraryOk = true;
async function fetchItemLibrary() {
  const { data, error } = await sb.from('item_library').select('id, created_by, name, name_key, weight, worth, notes').order('name', { ascending: true });
  if (error) { itemLibraryOk = false; itemLibrary = []; return; }
  itemLibraryOk = true;
  itemLibrary = data || [];
}
function itemLibraryKey(name) { return String(name || '').trim().toLowerCase().replace(/\s+/g, ' '); }
// A name already in the library is left as it is (the first one saved wins).
async function saveToItemLibrary(rows) {
  if (!itemLibraryOk || !currentUser) return;
  const known = new Set(itemLibrary.map(l => l.name_key));
  const fresh = [];
  for (const r of rows) {
    const key = itemLibraryKey(r.name);
    if (!key || known.has(key)) continue;
    known.add(key);
    fresh.push({ created_by: currentUser.id, name: String(r.name).trim(), name_key: key, weight: parseFloat(r.weight) || 0, worth: r.worth === '' || r.worth === undefined ? null : (parseFloat(r.worth) || 0), notes: String(r.notes || '').trim() });
  }
  if (!fresh.length) return;
  const { error } = await sb.from('item_library').upsert(fresh, { onConflict: 'name_key', ignoreDuplicates: true });
  if (error) console.error('Item library save failed', error);
}
// Typing a name that is in the library fills the row's blank weight, worth and notes.
function quickPickLibrary(i, el) {
  const lib = itemLibrary.find(l => l.name_key === itemLibraryKey(el.value));
  const r = quickItems[i];
  if (!lib || !r) return;
  const inputs = el.closest('tr').querySelectorAll('input'); // name, qty, weight, worth, notes
  r.name = lib.name; el.value = lib.name;
  if (r.weight === '' || r.weight === undefined) { r.weight = lib.weight; inputs[2].value = lib.weight; }
  if ((r.worth === '' || r.worth === undefined) && lib.worth !== null) { r.worth = lib.worth; inputs[3].value = lib.worth; }
  if (!String(r.notes || '').trim() && lib.notes) { r.notes = lib.notes; inputs[4].value = lib.notes; }
}
// "Use" in the library list: fill the first empty row (or add one) from the entry.
function quickUseLibrary(id) {
  const lib = itemLibrary.find(l => l.id === id);
  if (!lib) return;
  let row = quickItems.find(r => !String(r.name || '').trim());
  if (!row) { row = newQuickRow(); quickItems.push(row); }
  Object.assign(row, { name: lib.name, weight: lib.weight, worth: lib.worth === null ? '' : lib.worth, notes: lib.notes || '' });
  renderQuickAddModal();
}
async function deleteLibraryItem(id) {
  const { error } = await sb.from('item_library').delete().eq('id', id);
  if (error) { console.error('Item library delete failed', error); return; }
  await fetchItemLibrary();
  renderQuickAddModal();
}

// Saving the item (or companion) popup: adds the finished rows under Spells
// to d.spells and keeps only the magic modifier kinds it has. Returns what
// stops the save ('' = fine). A spell row that's been started but isn't
// complete stops it rather than being dropped.
function finishItemSpellsAndMods(d) {
  const isPotion = itemSpellRule(d) === 'potion';
  const uses = isPotion ? parseInt(d.potionUses === undefined ? potionUses(d) : d.potionUses) : 0;
  if (isPotion && !(uses >= 1)) return 'Give the potion at least 1 use.';
  if (itemCanHoldSpells(d)) {
    const started = itemSpellDrafts.filter(sp => sp.school || String(sp.name || '').trim());
    if (isPotion) for (const sp of started) sp.usesMax = uses; // a potion's spell takes the potion's uses
    if (started.some(sp => !itemSpellReady(sp))) return 'Finish each spell under Spells (school, spell, level and uses), or remove it with ✕.';
    const rule = itemSpellRule(d);
    // spells or an effect the GM has hidden (see veilItemMagic) still count here
    const total = (d.spells || []).length + started.length + ((d.veiled && d.veiled.spells) || []).length;
    const ruleError = rule === 'potion' && total + (String(d.effect || (d.veiled && d.veiled.effect) || '').trim() ? 1 : 0) !== 1 ? 'A potion has one spell or one effect: give it an Effect, or add a spell.'
      : itemSpellOneUse(rule) && total < 1 ? `A ${rule} needs at least one spell.` : '';
    if (ruleError) return ruleError;
    for (const sp of started) {
      if (!rule && sp.period === 'permanent') { (d.spells = d.spells || []).push({ school: sp.school, name: String(sp.name).trim(), level: parseInt(sp.level), period: 'permanent' }); continue; }
      const usesMax = itemSpellOneUse(rule) ? 1 : parseInt(sp.usesMax);
      (d.spells = d.spells || []).push({ school: sp.school, name: String(sp.name).trim(), level: parseInt(sp.level), usesMax, period: sp.period, usesLeft: usesMax });
    }
    // Potion, scroll and plaque spells are counted down, never refilled
    if (rule) for (const sp of d.spells || []) { sp.period = 'charges'; if (itemSpellOneUse(rule)) sp.usesMax = sp.usesLeft = 1; }
    resetItemSpellDraft();
  }
  // A potion's uses: its spell's, or its effect's (counted on the potion)
  if (isPotion) {
    d.potionUses = uses;
    for (const sp of d.spells || []) if (parseInt(sp.usesMax) !== uses) { sp.usesMax = uses; sp.usesLeft = uses; }
    d.effect = String(d.effect || '').trim();
    if (d.effect && !(d.spells || []).length) {
      const left = parseInt(d.effectUsesLeft);
      d.effectUsesLeft = left >= 0 && left <= uses ? left : uses;
    } else { delete d.effect; delete d.effectUsesLeft; }
  } else { delete d.potionUses; delete d.effect; delete d.effectUsesLeft; }
  delete d.coin;
  if (!itemCanHoldSpells(d)) delete d.spells;
  // Magic modifiers: keep only the kinds this item has; void rows need a pool and an amount
  if (!itemHasModKind(d, 'defense')) for (const f of MAGIC_MOD_FIELDS.defense) delete d[f];
  if (!itemHasModKind(d, 'offense')) { delete d.magicDamageBeforeDivider; delete d.magicCritBonus; } // a weapon's older to-hit/damage fields stay
  if (itemHasModKind(d, 'void')) d.magicVoid = (d.magicVoid || []).filter(v => v && v.pool && parseFloat(v.amount));
  if (!itemHasModKind(d, 'void') || !(d.magicVoid || []).length) { delete d.magicVoid; delete d.magicVoidStacks; }
  delete d._mod_offense; delete d._mod_defense; delete d._mod_void;
  return '';
}

// Companions (char.companions): name (required), description, resistanceAdd,
// hp, hpAdd, notes, magic modifiers and spells. Edited in itemDraft by the
// companion popup; editingCompanionIdx is the one being edited, or null.
let editingCompanionIdx = null;
function confirmCompanion() {
  const char = state.characters[state.activeChar];
  const d = itemDraft;
  if (!char || !d) return;
  const err = msg => { const el = document.getElementById('ai-error'); el.textContent = msg; el.style.display = 'block'; };
  d.name = String(d.name || '').trim();
  if (!d.name) return err('Give the companion a name.');
  const problem = finishItemSpellsAndMods(d);
  if (problem) return err(problem);
  if (!char.companions) char.companions = [];
  if (editingCompanionIdx !== null && char.companions[editingCompanionIdx]) char.companions[editingCompanionIdx] = d;
  else char.companions.push(d);
  itemDraft = null;
  editingCompanionIdx = null;
  saveState();
  closeModal();
  renderCompanionsModule();
}
async function removeCompanion(idx) {
  const char = state.characters[state.activeChar];
  const c = char && (char.companions || [])[idx];
  if (!c || !await appConfirm('Remove ' + (c.name || 'this companion') + '?', 'Remove')) return;
  char.companions.splice(idx, 1);
  saveState();
  renderCompanionsModule();
}
// What holds a spell cast from the Inventory, Combat or Companions page: an
// item by its index, or a companion (stored with type 'Companion') as 'c' + its index.
function spellHolderOf(char, ref) {
  if (typeof ref === 'string' && ref[0] === 'c') return (char.companions || [])[parseInt(ref.slice(1))];
  return (char.items || [])[ref];
}

// The item popup's Magic Modifiers section: optional kinds (e.g. defense on a
// weapon) are added with their button and removed with ✕; void has a row per pool.
function addItemModKind(kind) { if (!itemDraft) return; itemDraft['_mod_' + kind] = true; if (kind === 'void' && !(itemDraft.magicVoid || []).length) itemDraft.magicVoid = [{ pool: '', amount: '' }]; renderAddItemModal(); }
function removeItemModKind(kind) {
  if (!itemDraft) return;
  delete itemDraft['_mod_' + kind];
  if (kind === 'void') { delete itemDraft.magicVoid; delete itemDraft.magicVoidStacks; } else for (const f of MAGIC_MOD_FIELDS[kind] || []) delete itemDraft[f];
  renderAddItemModal();
}
function addItemVoidRow() { if (!itemDraft) return; (itemDraft.magicVoid = itemDraft.magicVoid || []).push({ pool: '', amount: '' }); renderAddItemModal(); }
function removeItemVoidRow(i) { if (!itemDraft || !itemDraft.magicVoid) return; itemDraft.magicVoid.splice(i, 1); renderAddItemModal(); }
function setItemVoidRow(i, field, value) { if (itemDraft && itemDraft.magicVoid && itemDraft.magicVoid[i]) itemDraft.magicVoid[i][field] = value; }

// The item popup's Spells section: each "Add spell" click opens a selection
// row (a draft in itemSpellDrafts: school, spell, fixed level, usage limit);
// ✕ drops a row. Saving the item adds every filled-in row to itemDraft.spells
// as { school, name, level, usesMax, period, usesLeft } (see confirmAddItem).
let itemSpellDrafts = [];
function resetItemSpellDraft() { itemSpellDrafts = []; }
function openItemSpellRow() { itemSpellDrafts.push({ school: '', name: '', level: 16, usesMax: 1, period: 'day' }); renderAddItemModal(); }
function closeItemSpellRow(i) { itemSpellDrafts.splice(i, 1); renderAddItemModal(); }
function itemSpellReady(s) {
  return !!(s && s.school && String(s.name || '').trim() && parseInt(s.level) >= 1 && (s.period === 'permanent' || parseInt(s.usesMax) >= 1));
}
function setItemSpellDraft(i, field, value, rerender) {
  const s = itemSpellDrafts[i];
  if (!s) return;
  s[field] = value;
  if (field === 'school') s.name = '';
  if (rerender) renderAddItemModal();
}
// The item popup's Find box: every catalog spell as "Name — School", and
// picking one fills in that row's school and spell. A typed name that matches
// exactly one spell (ignoring case) works too.
const SPELL_SEARCH_SEP = ' — ';
function spellSearchOptions() {
  return sortSpellsForPicking(SPELLS).map(sp => ({ value: sp.name + SPELL_SEARCH_SEP + sp.school, label: spellPickLabel(sp) + SPELL_SEARCH_SEP + sp.school }));
}
// The order of every list a catalog spell is picked from, and of the spells in
// each spell book on the Spells page: 'name' (A-Z) or
// 'cost' (total spell points, lowest first, then A-Z). One choice for all of
// them, saved in this browser. Each list shows spellSortToggleHtml above it.
const SPELL_SORT_KEY = 'gs_spell_sort';
let spellSort = 'name';
try { if (localStorage.getItem(SPELL_SORT_KEY) === 'cost') spellSort = 'cost'; } catch (e) {}
function sortSpellsForPicking(list) {
  const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }) || String(a.school || '').localeCompare(String(b.school || ''));
  return [...list].sort(spellSort === 'cost' ? (a, b) => (parseFloat(a.cost) || 0) - (parseFloat(b.cost) || 0) || byName(a, b) : byName);
}
function spellPickLabel(sp) { return `${sp.name} (${parseFloat(sp.cost) || 0} SP)`; }
// redraw: the name of the function that draws the list again (none for the
// Spells page, which setSpellSort redraws itself).
function spellSortToggleHtml(redraw) {
  const btn = (key, label, title) => `<button type="button" class="btn btn-xs ${spellSort === key ? 'btn-gold' : 'btn-dim'}" aria-pressed="${spellSort === key}" title="${title}" onclick="setSpellSort('${key}');${redraw ? redraw + '()' : ''}">${label}</button>`;
  return `<span class="spell-sort">Sort spells: ${btn('name', 'A–Z', 'Alphabetical')}${btn('cost', 'Spell points', 'Total spell points, lowest first')}</span>`;
}
function setSpellSort(key) {
  spellSort = key === 'cost' ? 'cost' : 'name';
  try { localStorage.setItem(SPELL_SORT_KEY, spellSort); } catch (e) {}
  if (state.activeView === 'spell' && state.characters[state.activeChar]) renderSpellModule(); // the spell books, also behind a popup
}
function pickItemSpellBySearch(i, text) {
  const s = itemSpellDrafts[i];
  const t = String(text || '').trim();
  if (!s || !t) return;
  const cut = t.lastIndexOf(SPELL_SEARCH_SEP);
  let sp = cut > 0 ? SPELLS.find(x => x.name === t.slice(0, cut) && x.school === t.slice(cut + SPELL_SEARCH_SEP.length)) : null;
  if (!sp) { const byName = SPELLS.filter(x => x.name.toLowerCase() === t.toLowerCase()); if (byName.length === 1) sp = byName[0]; }
  if (!sp) return;
  s.school = sp.school;
  s.name = sp.name;
  renderAddItemModal();
}
function removeItemSpellFromDraft(i) {
  if (!itemDraft || !itemDraft.spells) return;
  itemDraft.spells.splice(i, 1);
  renderAddItemModal();
}

// Casting a spell from an item (the Cast button under it on the Inventory
// and Combat pages): no spell points, always succeeds, uses one of the item's uses; a
// character in a group then gets the usual "Mark duration?" step.
let itemCastState = null;
function openItemCastModal(itemIdx, spellIdx) {
  const char = state.characters[state.activeChar];
  const it = char && spellHolderOf(char, itemIdx);
  const sp = it && (it.spells || [])[spellIdx];
  if (!sp) return;
  const def = SPELLS.find(x => x.name === sp.name && x.school === sp.school);
  // A scroll's or plaque's spell is cast in Scrollcast / Plaque mode (spell
  // points and a success roll); the item cast below is only for one the
  // catalog has no costs for.
  const oneUse = itemSpellRule(it);
  if (itemSpellOneUse(oneUse) && def && def.costs) {
    openSpellCastModal(def, oneUse, { itemIdx, spellIdx, itemName: it.name || oneUse, level: sp.level });
    return;
  }
  itemCastState = { itemIdx, spellIdx };
  const left = itemSpellUsesLeft(sp, char);
  openModal(`
    <h3>Cast: ${escapeHtml(sp.name)}</h3>
    <div class="note">From ${escapeHtml(it.name || 'this item')}. Cast at level ${sp.level}, with no spell points, and it always succeeds.</div>
    <div class="form-row">
      <div class="computed-item"><span class="ci-label">Level</span><span class="ci-value">${sp.level}</span></div>
      <div class="computed-item"><span class="ci-label">Duration</span><span class="ci-value" style="font-size:calc(13px * var(--fs))">${escapeHtml(spellDurationText(def && def.duration, sp.level))}</span></div>
      <div class="computed-item"><span class="ci-label">Uses</span><span class="ci-value" style="font-size:calc(13px * var(--fs))">${escapeHtml(itemSpellUsageText(sp, char, itemSpellRule(it)))}${left > 0 && !itemSpellOneUse(itemSpellRule(it)) ? ` → ${left - 1} after this` : ''}</span></div>
    </div>
    ${left > 0 ? '' : '<div class="warn">No uses left. Reset its uses (↺) when they come back.</div>'}
    ${itemSpellOneUse(itemSpellRule(it)) ? `<div class="warn">Casting uses this spell up${(it.spells || []).length === 1 ? ', and with it the ' + itemSpellRule(it) : ''}.</div>` : itemSpellRule(it) === 'potion' && left === 1 ? `<div class="warn">This is its last use: the potion${(parseInt(it.qty) || 1) > 1 ? ' (one of ' + it.qty + ')' : ''} will be used up.</div>` : ''}
    <div class="modal-actions">
      <button class="btn btn-dim" onclick="itemCastState=null;closeModal()">Cancel</button>
      <button class="btn btn-gold" ${left > 0 ? '' : 'disabled'} onclick="confirmItemCast()">Cast</button>
    </div>`, { className: 'plain-font' });
}
function confirmItemCast() {
  const char = state.characters[state.activeChar];
  const c = itemCastState;
  const it = char && c && spellHolderOf(char, c.itemIdx);
  const sp = it && (it.spells || [])[c.spellIdx];
  if (!sp || sp.period === 'permanent' || itemSpellUsesLeft(sp, char) <= 0) return;
  sp.usesLeft = itemSpellUsesLeft(sp, char) - 1;
  sp.periodIndex = itemSpellPeriodIndex(sp.period, characterClockSeconds(char)); // which period this use counts against
  const rule = itemSpellRule(it);
  if (itemSpellOneUse(rule)) {
    useUpItemSpell(char, c.itemIdx, c.spellIdx);
  } else if (rule === 'potion' && sp.usesLeft <= 0) {
    // used up: the next potion on this line starts full, or the line goes
    const qty = parseInt(it.qty) || 1;
    if (qty > 1) { it.qty = qty - 1; sp.usesLeft = parseInt(sp.usesMax) || 0; }
    else char.items.splice(c.itemIdx, 1);
  }
  itemCastState = null;
  saveState();
  renderItemSpellPage();
  if (char.playGroupId) {
    const def = SPELLS.find(x => x.name === sp.name && x.school === sp.school);
    hardcastState = { spellName: sp.name, duration: spellDurationText(def && def.duration, sp.level), rawDuration: (def && def.duration) || '', durationLevel: sp.level, fromItem: it.name || 'an item', level: sp.level };
    openMarkDurationModal();
  } else closeModal();
}
// A scroll's or plaque's spell is gone once cast; the item goes with its last spell.
function useUpItemSpell(char, itemIdx, spellIdx) {
  const it = (char.items || [])[itemIdx];
  if (!it || !it.spells) return;
  it.spells.splice(spellIdx, 1);
  if (!it.spells.length) char.items.splice(itemIdx, 1);
}
// Use on a potion with an effect (not a spell): one use; when they run out,
// one potion is gone (the next on its line starts full).
async function usePotionEffect(itemIdx) {
  const char = state.characters[state.activeChar];
  const it = char && (char.items || [])[itemIdx];
  if (!it || !it.effect) return;
  const uses = potionUses(it);
  const left = (it.effectUsesLeft === undefined ? uses : parseInt(it.effectUsesLeft) || 0) - 1;
  if (left < 0) return;
  if (left === 0 && !await appConfirm(`Use the last of ${it.name || 'this potion'}${(parseInt(it.qty) || 1) > 1 ? ' (one of ' + it.qty + ')' : ''}?`)) return;
  if (left > 0) it.effectUsesLeft = left;
  else if ((parseInt(it.qty) || 1) > 1) { it.qty = (parseInt(it.qty) || 1) - 1; it.effectUsesLeft = uses; }
  else char.items.splice(itemIdx, 1);
  saveState();
  renderItemSpellPage();
}
// ↺: the uses come back (a new day, a recharge...).
function rechargeItemSpell(itemIdx, spellIdx) {
  const char = state.characters[state.activeChar];
  const holder = char && spellHolderOf(char, itemIdx);
  const sp = holder && (holder.spells || [])[spellIdx];
  if (!sp || itemSpellRule(holder) || sp.period === 'permanent') return; // potions, scrolls and plaques don't come back; permanent spells have no uses
  sp.usesLeft = parseInt(sp.usesMax) || 0;
  sp.periodIndex = itemSpellPeriodIndex(sp.period, characterClockSeconds(char));
  saveState();
  renderItemSpellPage();
}
// Item spells are cast from the Inventory page and the Combat page; redraw
// whichever one is showing.
function renderItemSpellPage() {
  if (state.activeView === 'combat') renderCombatModule();
  else if (state.activeView === 'companions') renderCompanionsModule();
  else renderInventoryModule();
}

// Storage Locations: containers are the keys of char.storageCapacities (a
// capacity, or null for no limit) plus any location an item already names;
// char.storageOnPerson marks the ones worn/carried, whose weight counts
// toward Weight Carried, unless char.storageNoEncumber marks them as adding
// no weight (a bag of holding). The Add/Edit Container popup edits containerDraft;
// editingContainerName is the container being edited, or null when adding.
let containerDraft = null;
let editingContainerName = null;

function confirmContainer() {
  const char = state.characters[state.activeChar];
  const d = containerDraft;
  if (!char || !d) return;
  const err = msg => { const el = document.getElementById('ct-error'); el.textContent = msg; el.style.display = 'block'; };
  const name = String(d.name || '').trim();
  const reserved = ['on person', 'carried', ON_PERSON_LOCATION.toLowerCase()];
  if (!name) return err('Give the container a name.');
  if (reserved.includes(name.toLowerCase())) return err('"' + name + '" is reserved for items carried on your person.');
  if (name !== editingContainerName && itemLocations(char).some(l => l.toLowerCase() === name.toLowerCase())) return err('There is already a container called "' + name + '".');
  const capText = String(d.capacity === undefined || d.capacity === null ? '' : d.capacity).trim();
  const capacity = capText === '' ? null : parseFloat(capText);
  if (capacity !== null && !(capacity >= 0)) return err('Capacity must be a number (or blank for no limit).');

  if (!char.storageCapacities) char.storageCapacities = {};
  if (!char.storageOnPerson) char.storageOnPerson = {};
  if (!char.storageNoEncumber) char.storageNoEncumber = {};
  const old = editingContainerName;
  if (old !== null && old !== name) {
    // Renaming: the items inside follow the container
    delete char.storageCapacities[old];
    if (char.storageOrder) char.storageOrder = char.storageOrder.map(n => n === old ? name : n);
    delete char.storageOnPerson[old];
    delete char.storageNoEncumber[old];
    if (char.storageHideContents && char.storageHideContents[old]) { delete char.storageHideContents[old]; char.storageHideContents[name] = true; }
    for (const it of char.items || []) if ((it.location || '').trim() === old) it.location = name;
  }
  char.storageCapacities[name] = capacity;
  if (d.onPerson) char.storageOnPerson[name] = true; else delete char.storageOnPerson[name];
  if (d.noEncumber) char.storageNoEncumber[name] = true; else delete char.storageNoEncumber[name];
  containerDraft = null;
  editingContainerName = null;
  saveState();
  closeModal();
  renderInventoryModule();
}

// Deleting a container moves whatever is in it to moveTo ('' = On Person,
// or another container's name).
function confirmDeleteContainer(name, moveTo) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  for (const it of char.items || []) if ((it.location || '').trim() === name) it.location = moveTo || '';
  if (char.storageCapacities) delete char.storageCapacities[name];
  if (char.storageOnPerson) delete char.storageOnPerson[name];
  if (char.storageNoEncumber) delete char.storageNoEncumber[name];
  if (char.storageHideContents) delete char.storageHideContents[name];
  if (char.storageOrder) char.storageOrder = char.storageOrder.filter(n => n !== name);
  collapsedItemGroups.delete(name);
  saveState();
  closeModal();
  renderInventoryModule();
}

// Storage Locations' Hide Contents tick: the container's items aren't listed
// in the Inventory's item table (char.storageHideContents, saved with the character).
function setContainerHideContents(name, on) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  if (!char.storageHideContents) char.storageHideContents = {};
  if (on) char.storageHideContents[name] = true; else delete char.storageHideContents[name];
  saveState();
  renderInventoryModule();
}

// ▲/▼: move a container one place in char.storageOrder (saved with the character).
function moveContainer(name, dir) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const list = itemLocations(char);
  const i = list.indexOf(name), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  char.storageOrder = list;
  saveState();
  renderInventoryModule();
}

// Show/hide a location's items in the Items list (not saved).
let collapsedItemGroups = new Set();
// Items whose magic / spell rows are folded on the Inventory (kept while the page is open).
let collapsedItemRows = new WeakSet();
function toggleItemRows(idx) {
  const char = state.characters[state.activeChar];
  const it = char && (char.items || [])[idx];
  if (!it) return;
  if (collapsedItemRows.has(it)) collapsedItemRows.delete(it); else collapsedItemRows.add(it);
  renderInventoryModule();
}
// The Inventory's sections in the player's order (char.inventorySectionOrder,
// set with ▲/▼); sections not placed yet keep their default place at the end.
function inventorySectionOrder(char) {
  const saved = (char.inventorySectionOrder || []).filter(s => INVENTORY_SECTIONS.includes(s));
  return [...saved, ...INVENTORY_SECTIONS.filter(s => !saved.includes(s))];
}
// ▲/▼ on a section header: swap it with the next section shown above or below.
function moveInventorySection(name, dir) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const order = inventorySectionOrder(char);
  const shown = [...document.querySelectorAll('.inventory-table tr.item-group:not(.item-subgroup)')].map(r => r.dataset.group);
  const j = shown.indexOf(name) + dir;
  if (j < 0 || j >= shown.length) return;
  const a = order.indexOf(name), b = order.indexOf(shown[j]);
  [order[a], order[b]] = [order[b], order[a]];
  char.inventorySectionOrder = order;
  saveState();
  renderInventoryModule();
}
function toggleItemGroup(name) {
  if (collapsedItemGroups.has(name)) collapsedItemGroups.delete(name); else collapsedItemGroups.add(name);
  renderInventoryModule();
}

function updateItem(idx, field, value) {
  const char = state.characters[state.activeChar];
  if (!char || !char.items || !char.items[idx]) return;
  char.items[idx][field] = value;
  saveState();
  if (state.activeView === 'inventory' && (field === 'weight' || field === 'qty' || field === 'worth' || field === 'av' || field === 'pr')) renderInventoryModule();
}

// Catalog picks: each apply* fills an item's stats from the catalog entry.
// Used by the inventory table's dropdowns (select*) and the Add Item popup.
function applyArmorType(item, armorName) {
  item.armorType = armorName;
  const def = ARMOR.find(a => a.name === armorName);
  if (def) {
    item.av = def.av;
    item.pr = def.pr;
    item.weight = def.weight;
    if (!item.worth) item.worth = def.cost;
  }
}
function applyWeaponModel(item, weaponName) {
  item.weaponModel = weaponName;
  const def = WEAPONS.find(w => w.name === weaponName);
  if (def) {
    item.weight = def.weight;
    if (!item.worth) item.worth = def.cost;
    item.stn1h = def.stn_1h; item.stn2h = def.stn_2h; item.stmod = def.stmod;
    item.cdn1h = def.cdn_1h; item.cdn2h = def.cdn_2h; item.cdmod = def.cdmod;
    item.damageDice = def.damage_dice; item.dividingDie = def.dividing_die;
    item.speedMissile = def.speed_missile; item.speedMelee = def.speed_melee; item.speedReadied = def.speed_readied;
    item.weaponProtection = def.protection; item.threatRange = def.threat_range; item.range = def.range;
    if (def.notes && !String(item.notes || '').trim()) item.notes = def.notes;
  }
}
function applyCoinType(item, coinName) {
  const def = COINAGE.find(c => `${c.name} (${c.metal})` === coinName);
  if (def) {
    item.name = def.name;
    item.weight = def.weight;
    item.worth = def.worthInHorn;
  }
}
function applyAmmoType(item, ammoName) {
  if (!ammoName) { delete item.ammoBase; return; } // "— custom —"
  const def = AMMUNITION.find(a => a.name === ammoName);
  if (def) {
    item.ammoBase = def.name;
    item.name = def.name;
    item.damageDice = def.damage_dice;
    item.dividingDie = def.dividing_die;
    item.weight = def.weight;
    if (!item.worth) item.worth = def.cost;
  }
}
function applyShieldType(item, shieldName) {
  item.shieldType = shieldName;
  const def = SHIELDS.find(s => s.name === shieldName);
  if (def) {
    item.av = def.av;
    item.pr = def.pr;
    item.weight = def.weight;
    if (!item.worth) item.worth = def.cost;
  }
}
function applyBasicItem(item, itemName) {
  const def = BASIC_ITEMS.find(b => b.class === item.itemClass && b.name === itemName);
  item.basicItemName = itemName;
  if (def) {
    item.name = def.name;
    item.weight = def.weight;
    item.worth = def.worth;
    item.notes = def.notes;
  }
}

function selectArmorType(idx, armorName) {
  const char = state.characters[state.activeChar];
  if (!char || !char.items || !char.items[idx]) return;
  applyArmorType(char.items[idx], armorName);
  saveState();
  renderInventoryModule();
}

// The Combat page's Applied Spell Mods fields (see combatSpellMods)
function updateSpellMod(field, value) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const extras = char.combatExtras || (char.combatExtras = {});
  const m = extras.spellMods || (extras.spellMods = {});
  if (field === 'damageRoll') m.damageRoll = String(value || '').trim(); else m[field] = value === '' ? '' : (parseFloat(value) || 0);
  saveState();
  renderCombatModule();
}

// The ↺ in Applied Spell Mods: clears all three rows
function resetSpellMods() {
  const char = state.characters[state.activeChar];
  if (!char || !char.combatExtras || !char.combatExtras.spellMods) return;
  const m = char.combatExtras.spellMods;
  for (const f of SPELL_MOD_FIELDS) delete m[f];
  delete m.damageRoll;
  saveState();
  renderCombatModule();
}

function updateCombatExtra(field, value) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  if (!char.combatExtras) char.combatExtras = {};
  char.combatExtras[field] = value;
  saveState();
  renderCombatModule();
}

function updateOtherBonus(idx, field, value) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  if (!char.combatExtras) char.combatExtras = {};
  if (!char.combatExtras.otherBonuses) char.combatExtras.otherBonuses = [{},{},{}];
  while (char.combatExtras.otherBonuses.length < 3) char.combatExtras.otherBonuses.push({});
  char.combatExtras.otherBonuses[idx][field] = value;
  saveState();
  renderCombatModule();
}

function updateSpellState(poolName, field, value) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  if (char.playGroupId) {
    const grp = myGroups.find(g => g.id === char.playGroupId);
    if (grp) settleCharacterRecovery(char, grp.clock_seconds, {});
  }
  if (!char.spellState) char.spellState = {};
  if (!char.spellState[poolName]) char.spellState[poolName] = {};
  if (field === 'current') {
    // Whole points only; typing a value also drops any partial point of recovery progress.
    char.spellState[poolName].current = Math.round(parseFloat(value) || 0);
    delete char.spellState[poolName].frac;
  } else {
    char.spellState[poolName][field] = parseFloat(value) || 0;
  }
  saveState();
  renderSpellModule();
  if (openSpellPool && document.getElementById('modal-overlay').classList.contains('open')) renderSpellPoolModal();
}

// Ticks or unticks one void source in the Spell Pool Reduction popup. The
// first tick turns the automatic choice into an explicit one (every source
// keeps what it had), and ticking a non-stacking source unticks the others.
function setVoidSourceActive(key, checked) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const sources = voidSources(char);
  const src = sources.find(s => s.key === key);
  if (!src) return;
  if (!char.voidChoiceMade) {
    const active = voidActiveKeys(char, sources);
    sources.forEach(s => { s.it.voidActive = active.has(s.key); });
    char.voidChoiceMade = true;
  }
  if (checked && !src.stacks) sources.forEach(s => { if (!s.stacks) s.it.voidActive = false; });
  src.it.voidActive = !!checked;
  saveState();
  renderSpellModule();
  renderVoidSourcesModal();
}

// Hides a pool's column in the Spells page's Spell Points table (the pool
// itself is unchanged). "Show all" under the table brings them back.
function hideSpellPoolColumn(poolName) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const hidden = char.hiddenSpellPools || (char.hiddenSpellPools = []);
  if (!hidden.includes(poolName)) hidden.push(poolName);
  openSpellPool = null;
  closeModal();
  saveState();
  renderSpellModule();
}
function showAllSpellPoolColumns() {
  const char = state.characters[state.activeChar];
  if (!char) return;
  delete char.hiddenSpellPools;
  saveState();
  renderSpellModule();
}

function updateSpellEnhancer(poolName, field, value) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  if (!char.spellEnhancers) char.spellEnhancers = {};
  if (!char.spellEnhancers[poolName]) char.spellEnhancers[poolName] = {};
  char.spellEnhancers[poolName][field] = parseFloat(value) || 0;
  saveState();
  renderSpellModule();
  if (openSpellPool && document.getElementById('modal-overlay').classList.contains('open')) renderSpellPoolModal();
}

let hardcastState = null;

function openHardcastModal(spellbookIdx) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const sp = (char.spellbook||[])[spellbookIdx];
  if (!sp) return;
  const catalogEntry = SPELLS.find(s => s.name === sp.name && s.school === sp.school);
  if (!catalogEntry || !catalogEntry.costs) return;
  openSpellCastModal(catalogEntry, 'hardcast');
}

// The spell Cast popup, in one mode, set by where the spell is cast from:
// Hardcast from the Spells page, Scrollcast from a scroll and Plaque from a
// plaque in the inventory (fromItem = { itemIdx, spellIdx, itemName, level }; that
// spell is used up when the cast goes ahead).
function openSpellCastModal(catalogEntry, castMode, fromItem) {
  // The duration at the caster's spell level, as the Spells page shows it
  // (an item's spell at the item's level).
  const char = state.characters[state.activeChar];
  const level = fromItem ? fromItem.level : (char ? spellLevel(char, catalogEntry.school) : 0);
  hardcastState = {
    spellName: catalogEntry.name, school: catalogEntry.school, baseCosts: {...catalogEntry.costs},
    majorPool: SPELL_SCHOOL_TO_POOL[catalogEntry.school], spellSuccessBase: parseFloat(catalogEntry.spellSuccess) || 0,
    rawDuration: catalogEntry.duration || '', durationLevel: level,
    duration: catalogEntry.duration ? spellDurationText(catalogEntry.duration, level) : '',
    castMode,
    castItem: fromItem || null,
    substitute: {}, // { 'Death SP': true/false } — hardcast only
    overcastSpirit: 0, overcastMajor: 0, // hardcast only
  };
  renderHardcastModal();
}

function toggleHardcastSubstitute(poolKey) {
  hardcastState.substitute[poolKey] = !hardcastState.substitute[poolKey];
  renderHardcastModal();
}

function updateHardcastOvercast(field, value) {
  hardcastState[field] = Math.max(0, parseInt(value) || 0);
  renderHardcastModal();
}

// Shared cost computation for all three cast modes.
function computeCastCosts(hs, poolByName) {
  const mode = hs.castMode || 'hardcast';
  let finalCosts = {};
  let notes = [];
  let missingPools = [];

  for (const [school, amount] of Object.entries(hs.baseCosts)) {
    const poolName = COST_KEY_TO_POOL[school] || `${school} SP`;
    const poolInfo = poolByName[poolName];
    let componentCost = amount;

    if (mode === 'scroll' || mode === 'plaque') {
      if (!poolInfo) missingPools.push(poolName);
      const mult = mode === 'plaque' ? 0.5 : 0.1;
      const floor = Math.max(1, Math.ceil(amount * 0.1));
      componentCost = Math.max(floor, Math.ceil(amount * mult));
    } else if (mode === 'hardcast') {
      const reduction = poolInfo ? poolInfo.spReduction : 0;
      if (reduction) {
        const floor = Math.max(1, Math.ceil(amount * 0.1));
        componentCost = Math.max(floor, amount - reduction);
      }
    }

    if (mode === 'hardcast' && poolName !== 'Spirit SP' && hs.substitute[poolName]) {
      const ratio = poolInfo ? poolInfo.conversionRatio : 3;
      const spiritNeeded = Math.ceil(componentCost * ratio);
      finalCosts['Spirit SP'] = (finalCosts['Spirit SP']||0) + spiritNeeded;
      notes.push(`${school} ${componentCost} substituted → ${spiritNeeded} Spirit (${ratio}:1)`);
    } else {
      finalCosts[poolName] = (finalCosts[poolName]||0) + componentCost;
    }
  }

  if (mode === 'hardcast') {
    finalCosts['Spirit SP'] = (finalCosts['Spirit SP']||0) + hs.overcastSpirit;
    if (hs.majorPool && hs.majorPool !== 'Spirit SP') {
      finalCosts[hs.majorPool] = (finalCosts[hs.majorPool]||0) + hs.overcastMajor;
    }
  }

  return { finalCosts, notes, missingPools };
}

// Scroll/Plaque-specific ability checks — separate from simple current-SP shortfalls.
function checkCastEligibility(hs, poolByName) {
  const mode = hs.castMode || 'hardcast';
  const issues = [];
  if (mode === 'scroll' || mode === 'plaque') {
    for (const [school, amount] of Object.entries(hs.baseCosts)) {
      const poolName = COST_KEY_TO_POOL[school] || `${school} SP`;
      const poolInfo = poolByName[poolName];
      if (!poolInfo || !(poolInfo.maxSP >= 1)) {
        issues.push(`No points in ${poolName}: ${mode === 'scroll' ? 'a scroll needs' : 'plaques need'} at least one point in every spell point pool the spell uses (no Spirit substitution).`);
        continue;
      }
      if (mode === 'plaque' && poolInfo.maxSP < amount) {
        issues.push(`${poolName}: max SP (${poolInfo.maxSP}) is below the spell's full cost (${amount}) — plaques only work for spells you could already hardcast.`);
      }
      if (mode === 'scroll' && amount > poolInfo.maxSP * 2) {
        issues.push(`${poolName}: spell's full cost (${amount}) exceeds twice your max SP (${poolInfo.maxSP*2}) — too powerful to scrollcast.`);
      }
    }
  }
  return issues;
}

function renderHardcastModal() {
  const char = state.characters[state.activeChar];
  const hs = hardcastState;
  const mode = hs.castMode || 'hardcast';
  const pools = computeSpellPools(char);
  const poolByName = {};
  for (const p of pools) poolByName[p.name] = p;

  const { finalCosts, notes, missingPools } = computeCastCosts(hs, poolByName);
  const eligibilityIssues = checkCastEligibility(hs, poolByName);

  const spiritSuccessSkval = getSkillSkval(char, 'Spirit Success');
  const majorSuccessSkillMap = {
    'Animist SP':'Animist Success','Artificer SP':'Artificer Success','House of Air SP':'Air Success',
    'House of Chaos SP':'Chaos SP success','House of Death SP':'Death Success','House of Earth SP':'Earth Success',
    'House of Fire SP':'Fire Success','House of Order SP':'Order SP Success','House of Water SP':'Water Success',
    'Necromantic SP':'Necromantic Success','Restorative SP':'Restorative Success','Shade SP':'Shade Success',
    'House of Life SP':'House of Life Success','Mentalist SP':'Mentalist Success',
  };
  const majorSuccessSkillName = majorSuccessSkillMap[hs.majorPool];
  const majorSuccessSkval = majorSuccessSkillName ? getSkillSkval(char, majorSuccessSkillName) : 0;
  const majorPoolInfo = poolByName[hs.majorPool];
  const successBonus = majorPoolInfo ? majorPoolInfo.successBonus : 0;
  const overcastBonus = mode === 'hardcast' ? (hs.overcastSpirit + hs.overcastMajor) : 0;
  const successMod = parseFloat(char.spellSuccessMod) || 0;
  const totalSuccess = Math.round((hs.spellSuccessBase + spiritSuccessSkval + majorSuccessSkval + successBonus + overcastBonus + successMod) * 10) / 10;
  hs.totalSuccess = totalSuccess;

  const shortfalls = Object.entries(finalCosts).filter(([poolName, needed]) => {
    const info = poolByName[poolName];
    return !info || info.currentSP < needed;
  });
  const canCast = shortfalls.length === 0 && eligibilityIssues.length === 0;

  const modeHelp = {
    hardcast: 'Full SP cost from your own pools. Spirit substitution and overcasting for extra success are both available.',
    plaque: 'Half SP cost, but only for a spell you could already hardcast: no substitution, must have every power source type trained, and no overcasting.',
    scroll: '1/10 SP cost, and can exceed your own ability (up to 2× your max in any pool), but needs at least one point in every spell point pool the spell uses, no substitution, no overcasting.'
  };
  const modeLabel = { hardcast: 'Hardcast', plaque: 'Plaque', scroll: 'Scrollcast' }[mode];
  const castItem = hs.castItem && (char.items || [])[hs.castItem.itemIdx];

  openModal(`
    <h3>Cast: ${hs.spellName}</h3>
    <div class="note">${hs.castItem ? `From ${escapeHtml(hs.castItem.itemName)} — ` : ''}${hs.school} — base cost ${Object.entries(hs.baseCosts).map(([s,v])=>`${s} ${v}`).join(', ')}${hs.duration ? ` — duration ${escapeHtml(hs.duration)}` : ''}</div>

    <div style="display:flex;gap:8px;margin-bottom:12px">
      <span class="btn btn-gold" style="cursor:default">${modeLabel}</span>${infoTip(modeHelp[mode])}
    </div>
    ${hs.castItem ? `<div class="warn">Casting uses this spell up${castItem && (castItem.spells || []).length === 1 ? ', and with it the ' + (mode === 'scroll' ? 'scroll' : 'plaque') : ''}.</div>` : ''}

    ${mode === 'hardcast' ? `
    <div style="font-size:calc(11px * var(--fs));color:var(--gold-dim);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px">Substitute with Spirit?</div>
    ${Object.entries(hs.baseCosts).filter(([s])=>s!=='Spirit').map(([school, amount]) => {
      const poolName = COST_KEY_TO_POOL[school] || `${school} SP`;
      const info = poolByName[poolName];
      const ratio = info ? info.conversionRatio : 3;
      return `<label style="display:flex;align-items:center;gap:6px;margin-bottom:4px;cursor:pointer">
        <input type="checkbox" ${hs.substitute[poolName]?'checked':''} onchange="toggleHardcastSubstitute('${poolName}')">
        ${school} ${amount} → ${ratio}:1 Spirit substitution (would cost ${Math.ceil(amount*ratio)} Spirit instead)
      </label>`;
    }).join('') || '<div class="note">No non-Spirit components to substitute.</div>'}

    <hr class="divider">
    <div style="font-size:calc(11px * var(--fs));color:var(--gold-dim);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px">Add Points to Increase Success (+1% each)</div>
    <div class="form-row">
      <div class="form-group"><label>Extra Spirit</label><input type="number" class="w-sm" value="${hs.overcastSpirit}" onchange="updateHardcastOvercast('overcastSpirit',this.value)"></div>
      ${hs.majorPool && hs.majorPool !== 'Spirit SP' ? `<div class="form-group"><label>Extra ${hs.school}</label><input type="number" class="w-sm" value="${hs.overcastMajor}" onchange="updateHardcastOvercast('overcastMajor',this.value)"></div>` : ''}
    </div>
    ` : ''}

    ${eligibilityIssues.length ? `<hr class="divider"><div class="warn">${eligibilityIssues.join('<br>')}</div>` : ''}

    <hr class="divider">
    <div style="font-size:calc(11px * var(--fs));color:var(--gold-dim);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px">Final Cost</div>
    <table class="skill-table" style="margin-bottom:8px">
      <thead><tr><th>Pool</th><th>SP Needed</th><th>Current SP</th><th></th></tr></thead>
      <tbody>
        ${Object.entries(finalCosts).map(([poolName, needed]) => {
          const info = poolByName[poolName];
          const short = !info || info.currentSP < needed;
          return `<tr><td>${poolName}</td><td>${needed}</td><td>${info ? info.currentSP : '—'}</td><td style="color:${short?'#c05050':'var(--trained-b)'}">${short ? 'SHORT' : 'OK'}</td></tr>`;
        }).join('')}
      </tbody>
    </table>
    ${hs.castItem ? '' : `<div class="computed-item" style="margin:18px 0 8px"><span class="ci-label" style="font-size:calc(11px * var(--fs));color:var(--gold-dim);letter-spacing:1px">Success Chance (before the GM's d50)${infoTip(`Base ${hs.spellSuccessBase} + Spirit Success [${spiritSuccessSkval}] + ${hs.school} Success [${majorSuccessSkval}] + Magic Bonus [${successBonus}]${mode==='hardcast' ? ` + Overcast [${overcastBonus}]` : ''} + Spell Success Modifier [${successMod}]`)}</span><span class="ci-value skval" style="font-size:calc(20px * var(--fs))">${totalSuccess}</span></div>`}

    <div class="modal-actions">
      <button class="btn btn-dim" onclick="closeModal()">Cancel</button>
      <button class="btn btn-gold" ${canCast ? '' : 'disabled title="Not enough SP, or this spell doesn\'t qualify for this cast mode"'} onclick="confirmHardcast()">Cast</button>
    </div>`);
}

// ---------- preparing a spell in combat ----------
// char.preparedSpell = { name, school, book, encounterId, at }: the one spell
// the character has ready (Spells page, while in an active combat). It shows
// on their combat card with Cast; chat's /cast casts it; casting it (spending
// the points) clears it, so another can be prepared.
const charCombatCache = {};   // character row id -> { at, encounterId }
// The active combat the character is in (its group's, with it as a combatant), or null.
async function characterActiveCombat(char, force) {
  const appId = Object.keys(state.characters).find(k => state.characters[k] === char);
  const rowId = appId && charRowIds[appId];
  if (!rowId || !char.playGroupId) return null;
  const hit = charCombatCache[rowId];
  if (hit && !force && Date.now() - hit.at < 15000) return hit.encounterId;
  const { data: encs } = await sb.from('combat_encounters').select('id').eq('group_id', char.playGroupId).eq('status', 'active');
  const ids = (encs || []).map(e => e.id);
  let encounterId = null;
  if (ids.length) {
    const { data: cc } = await sb.from('combat_combatants').select('encounter_id').in('encounter_id', ids).eq('character_id', rowId).limit(1);
    encounterId = (cc && cc[0]) ? cc[0].encounter_id : null;
  }
  charCombatCache[rowId] = { at: Date.now(), encounterId };
  return encounterId;
}
function charInCombatCached(char) {
  const appId = Object.keys(state.characters).find(k => state.characters[k] === char);
  const hit = appId && charCombatCache[charRowIds[appId]];
  return !!(hit && hit.encounterId);
}
// A preparation ends with its combat: when the combat it was made for is no
// longer active (or the character left it), it's cleared. Checked by the
// character's own app -- on load, on the Spells page, on /cast -- since only
// it can change the character. Returns true if it cleared one.
async function settlePreparedSpell(appId) {
  const char = state.characters[appId];
  const p = char && char.preparedSpell;
  if (!p) return false;
  let active = false;
  if (p.encounterId) {
    const { data, error } = await sb.from('combat_encounters').select('status').eq('id', p.encounterId).maybeSingle();
    if (error) return false;   // can't tell: leave it
    active = !!(data && data.status === 'active');
  }
  if (active) return false;
  delete char.preparedSpell;
  saveState();
  announceCharacterChange(appId);
  return true;
}
async function settleAllPreparedSpells() {
  let cleared = false;
  for (const appId of Object.keys(state.characters)) if (await settlePreparedSpell(appId)) cleared = true;
  if (cleared && typeof renderMain === 'function' && !CHAT_WINDOW && !document.getElementById('modal-overlay').classList.contains('open')) renderMain();
}
// "casts Fireball." in the character's group chat, for a cast made outside
// the chat (the combat card's Cast, the Spells page).
async function postCastToChat(appId, spellName) {
  const char = state.characters[appId];
  const rowId = charRowIds[appId];
  if (!char || !rowId || !char.playGroupId) return;
  const row = { group_id: char.playGroupId, character_id: rowId, kind: 'emote', body: `casts ${spellName}.`, payload: null };
  if (charDisplayName(char) !== char.name) row.payload = { as_name: charDisplayName(char) };
  const { error } = await sb.from('group_chat_messages').insert(row);
  if (error) console.error('Could not post the cast to the chat', error);
}

function preparedSpellIdx(char) {
  const p = char && char.preparedSpell;
  if (!p) return -1;
  return (char.spellbook || []).findIndex(s => s.name === p.name && s.school === p.school);
}
// Why the character couldn't hardcast this spell right now ([] = they can):
// a pool it needs that they don't have, or not enough points in it. Spirit
// substitution counts: if swapping the other schools for Spirit would cover
// it, that's enough.
function spellPrepProblems(char, idx) {
  const sp = (char.spellbook || [])[idx];
  const cat = sp && SPELLS.find(s => s.name === sp.name && s.school === sp.school);
  if (!cat || !cat.costs) return ["This spell has no cost in the spell catalog, so it can't be cast from here."];
  const pools = computeSpellPools(char);
  const byName = {};
  for (const p of pools) byName[p.name] = p;
  const shortOf = substitute => {
    const hs = { baseCosts: { ...cat.costs }, majorPool: SPELL_SCHOOL_TO_POOL[cat.school], castMode: 'hardcast', substitute, overcastSpirit: 0, overcastMajor: 0 };
    const { finalCosts } = computeCastCosts(hs, byName);
    return Object.entries(finalCosts).map(([pool, need]) => {
      const info = byName[pool];
      return !info ? `${pool}: not trained (needs ${need})` : info.currentSP < need ? `${pool}: needs ${need}, has ${info.currentSP}` : null;
    }).filter(Boolean);
  };
  const plain = shortOf({});
  if (!plain.length) return [];
  const all = {};
  for (const school of Object.keys(cat.costs)) { const pool = COST_KEY_TO_POOL[school] || `${school} SP`; if (pool !== 'Spirit SP') all[pool] = true; }
  return Object.keys(all).length && !shortOf(all).length ? [] : plain;
}
// Why a spell can't be prepared, in the app's own popup (the browser's alert
// box doesn't show everywhere, and can be switched off).
function prepMessage(html) {
  openModal(`<h3>Can't prepare</h3><div class="warn">${html}</div><div class="modal-actions"><button class="btn btn-dim" onclick="closeModal()">OK</button></div>`);
}
async function prepareSpell(idx) {
  const char = state.characters[state.activeChar];
  const sp = char && (char.spellbook || [])[idx];
  if (!sp) return;
  if (char.preparedSpell) { prepMessage(`${escapeHtml(charDisplayName(char) || 'This character')} is already preparing ${escapeHtml(char.preparedSpell.name)}. Cast it or Cancel Prep first.`); return; }
  const encounterId = await characterActiveCombat(char, true);
  if (!encounterId) { renderSpellModule(); prepMessage(`${escapeHtml(charDisplayName(char) || 'This character')} isn't in an active combat, so there's nothing to prepare for.`); return; }
  if (char.playGroupId) { const grp = myGroups.find(g => g.id === char.playGroupId); if (grp) settleCharacterRecovery(char, grp.clock_seconds, {}); }
  const problems = spellPrepProblems(char, idx);
  if (problems.length) { renderSpellModule(); prepMessage(`Not enough spell points to cast ${escapeHtml(sp.name)}:<br>` + problems.map(escapeHtml).join('<br>')); return; }
  char.preparedSpell = { name: sp.name, school: sp.school, book: sp.book || '', encounterId, at: new Date().toISOString() };
  saveState();
  announceCharacterChange(state.activeChar);
  renderSpellModule();
}
function cancelSpellPrep() {
  const char = state.characters[state.activeChar];
  if (!char || !char.preparedSpell) return;
  delete char.preparedSpell;
  saveState();
  announceCharacterChange(state.activeChar);
  if (state.activeView === 'spell') renderSpellModule(); else renderMain();
}
// Cast on a combat card, or chat's /cast: the usual Cast popup for the
// prepared spell, as that character (it becomes the selected one).
function castPreparedSpell(appId) {
  const char = state.characters[appId];
  const idx = preparedSpellIdx(char);
  if (idx < 0) { prepMessage(char && char.preparedSpell ? `${escapeHtml(char.preparedSpell.name)} isn't in ${escapeHtml(charDisplayName(char) || 'the character')}'s spell list any more.` : 'No spell is prepared.'); return false; }
  if (state.activeChar !== appId) {
    state.activeChar = appId;
    if (!CHAT_WINDOW) { try { localStorage.setItem('gs_active_char', appId); } catch (e) {} const sel = document.getElementById('char-select'); if (sel) sel.value = appId; renderSidebar(); }
  }
  openHardcastModal(idx);
  return true;
}

function confirmHardcast() {
  const char = state.characters[state.activeChar];
  if (!char || !hardcastState) return;
  const hs = hardcastState;
  if (char.playGroupId) {
    const grp = myGroups.find(g => g.id === char.playGroupId);
    if (grp) settleCharacterRecovery(char, grp.clock_seconds, {});
  }
  const pools = computeSpellPools(char);
  const poolByName = {};
  for (const p of pools) poolByName[p.name] = p;

  const { finalCosts } = computeCastCosts(hs, poolByName);
  hs.totalSpent = Object.values(finalCosts).reduce((s, n) => s + (parseFloat(n) || 0), 0);   // for the spell's experience

  if (!char.spellState) char.spellState = {};
  for (const [poolName, needed] of Object.entries(finalCosts)) {
    const info = poolByName[poolName];
    // Spend from the true value so a partial point of recovery progress is kept.
    setPoolTrueSP(char, poolName, (info ? info.trueSP : 0) - needed, info ? info.maxSP : 0);
  }
  if (hs.castItem) useUpItemSpell(char, hs.castItem.itemIdx, hs.castItem.spellIdx);
  // casting the prepared spell uses up the preparation
  const p = char.preparedSpell;
  const wasPrepared = !hs.castItem && p && p.name === hs.spellName && p.school === hs.school;
  if (wasPrepared) delete char.preparedSpell;
  saveState();
  announceCharacterChange(state.activeChar);
  // a prepared spell cast: "casts …" in the group's chat (from /cast, the chat window posts it)
  if (wasPrepared) {
    if (typeof chatCastPending !== 'undefined' && chatCastPending && typeof chatCastAnnounce === 'function') chatCastAnnounce(hs.spellName);
    else postCastToChat(state.activeChar, hs.spellName);
  }
  // SP is spent either way -- hardcastState stays alive through resolving
  // success and (if successful) marking a duration, closed out at the end
  // of that chain rather than here.
  // A scroll or plaque cast has no success roll: on to marking its duration
  if (hs.castItem) {
    hs.fromItem = hs.castItem.itemName; hs.level = hs.castItem.level;
    if (char.playGroupId) { renderMain(); openMarkDurationModal(); }
    else { hardcastState = null; closeModal(); renderMain(); }
    return;
  }
  openSpellResolveModal();
}

// Two rolls, per the Spell Success Rules: the GM's random roll (normally a
// d50) is added to the caster's success %, setting the target; the caster
// then rolls a d100 and must roll at or under that target. Either roll can be
// typed in (physical dice) or rolled online. Only on success does marking a
// duration make sense (see openMarkDurationModal).
function openSpellResolveModal() {
  const hs = hardcastState;
  if (!hs) return;
  openModal(`
    <h3>Resolve: ${escapeHtml(hs.spellName)}${infoTip(`Success chance ${hs.totalSuccess}% plus the GM's d50 roll sets the target. Then the caster rolls d100 and must roll at or under the target to succeed.`)}</h3>

    <div style="font-size:calc(11px * var(--fs));color:var(--gold-dim);text-transform:uppercase;letter-spacing:1px;margin-bottom:4px">1. GM roll (d50)</div>
    <div class="form-row" style="align-items:flex-end;margin-bottom:6px">
      <div class="form-group"><label>d50</label><input type="number" id="spell-gm-roll" class="w-sm" min="1" max="50" oninput="updateSpellResolve()"></div>
      <div class="form-group"><button class="btn btn-dim" onclick="rollSpellDie('spell-gm-roll',50)">Roll d50</button></div>
    </div>
    <div class="computed-item" style="margin-bottom:12px"><span class="ci-label">Target</span><span class="ci-value skval" id="spell-target" style="font-size:calc(20px * var(--fs))">—</span></div>

    <div style="font-size:calc(11px * var(--fs));color:var(--gold-dim);text-transform:uppercase;letter-spacing:1px;margin-bottom:4px">2. Caster roll (d100)</div>
    <div class="form-row" style="align-items:flex-end;margin-bottom:6px">
      <div class="form-group"><label>d100</label><input type="number" id="spell-cast-roll" class="w-sm" min="1" max="100" oninput="updateSpellResolve()"></div>
      <div class="form-group"><button class="btn btn-dim" onclick="rollSpellDie('spell-cast-roll',100)">Roll d100</button></div>
    </div>
    <div id="spell-resolve-result" style="min-height:22px;font-weight:bold;margin-bottom:8px"></div>

    <div class="modal-actions"><button class="btn btn-dim" onclick="skipSpellResolve()">Skip</button><button class="btn btn-gold" onclick="confirmSpellResolve()">Confirm</button></div>`);
}

function rollSpellDie(inputId, sides) {
  const input = document.getElementById(inputId);
  if (input) input.value = rollDie(sides);
  updateSpellResolve();
}

// Reads both rolls and shows the target and, once both are in, the outcome.
// Returns { gm, cast, target, success } with nulls for whatever is missing.
function readSpellResolve() {
  const hs = hardcastState;
  const g = document.getElementById('spell-gm-roll'), c = document.getElementById('spell-cast-roll');
  const gm = g ? parseInt(g.value) : NaN, cast = c ? parseInt(c.value) : NaN;
  const gmOk = gm >= 1 && gm <= 50, castOk = cast >= 1 && cast <= 100;
  const target = hs && gmOk ? Math.round((hs.totalSuccess + gm) * 10) / 10 : null;
  return { gm: gmOk ? gm : null, cast: castOk ? cast : null, target, success: target != null && castOk ? cast <= target : null };
}

function updateSpellResolve() {
  const hs = hardcastState;
  if (!hs) return;
  const r = readSpellResolve();
  const tEl = document.getElementById('spell-target');
  if (tEl) tEl.textContent = r.target != null ? `${hs.totalSuccess} + ${r.gm} = ${r.target}` : '—';
  const out = document.getElementById('spell-resolve-result');
  if (out) {
    if (r.success == null) out.innerHTML = '';
    else out.innerHTML = r.success
      ? `<span style="color:var(--trained-b)">Success — rolled ${r.cast} against ${r.target}</span>`
      : `<span style="color:#c05050">Failed — rolled ${r.cast} against ${r.target}</span>`;
  }
}

function skipSpellResolve() {
  hardcastState = null;
  closeModal();
  renderMain();
}

function confirmSpellResolve() {
  const hs = hardcastState;
  if (!hs) return;
  const r = readSpellResolve();
  if (r.gm == null || r.cast == null) { appAlert('Enter or roll both the GM d50 and the caster d100.'); return; }
  hs.gmRoll = r.gm; hs.castRoll = r.cast; hs.finalTarget = r.target;
  const char = state.characters[state.activeChar];
  if (char) { addSpellCastXP(char, r.success, hs.totalSpent); saveState(); }
  if (r.success && char && char.playGroupId) {
    openMarkDurationModal(r.cast);
  } else {
    hardcastState = null;
    closeModal();
    renderMain();
  }
}

// Only reachable on a successful cast for a character linked to a group --
// no group means nowhere to show the flag, so there's nothing to mark
// against. The amount and unit start at the spell's duration at the caster's
// level when its text can be worked out (it's free text, so not always);
// otherwise at 1 hour for the player to set from the duration shown.
const MARK_DURATION_UNITS = [[4752000, 'Goesi (60 days)'], [633600, 'Hawaaks (8 days)'], [79200, 'Days'], [3600, 'Hours'], [60, 'Minutes']];
function markDurationDefault(seconds) {
  if (!(seconds > 0)) return { amount: 1, unit: 3600 };
  // the biggest unit it fills a whole number of; else minutes (rounded up)
  for (const [unit] of MARK_DURATION_UNITS) if (seconds >= unit && seconds % unit === 0) return { amount: seconds / unit, unit };
  return { amount: Math.max(1, Math.ceil(seconds / 60)), unit: 60 };
}
function openMarkDurationModal(roll) {
  const hs = hardcastState;
  if (!hs) return;
  const dflt = markDurationDefault(spellDurationSeconds(hs.rawDuration, hs.durationLevel || 0));
  openModal(`
    <h3>${escapeHtml(hs.spellName)} — Success!</h3>
    <div class="note">${hs.fromItem ? `Cast from ${escapeHtml(hs.fromItem)} at level ${hs.level}.` : `Rolled ${roll} against a target of ${hs.finalTarget} (${hs.totalSuccess}% + GM d50 ${hs.gmRoll}).`}${hs.duration ? ` Duration: ${escapeHtml(hs.duration)}` : ''}</div>
    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;margin-bottom:8px">
      <input type="checkbox" id="mark-duration-check" checked onchange="document.getElementById('mark-duration-fields').style.display=this.checked?'flex':'none'">
      Mark duration?
    </label>
    <div id="mark-duration-fields" class="form-row" style="display:flex">
      <div class="form-group"><label>Amount</label><input type="number" id="mark-duration-amt" class="w-sm" value="${dflt.amount}" min="0" step="any"></div>
      <div class="form-group"><label>Unit</label>
        <select id="mark-duration-unit">
          ${MARK_DURATION_UNITS.slice().reverse().map(([sec, label]) => `<option value="${sec}" ${sec === dflt.unit ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="modal-actions"><button class="btn btn-gold" onclick="finishSpellCastWithDuration()">Done</button></div>`);
}

async function finishSpellCastWithDuration() {
  const hs = hardcastState;
  const char = state.characters[state.activeChar];
  const markCheck = document.getElementById('mark-duration-check');
  const marked = markCheck && markCheck.checked;
  if (marked && char && char.playGroupId) {
    const amt = parseFloat(document.getElementById('mark-duration-amt').value) || 0;
    const unitSec = parseInt(document.getElementById('mark-duration-unit').value) || 3600;
    const durationSeconds = amt * unitSec;
    const grp = myGroups.find(g => g.id === char.playGroupId);
    const rowId = charRowIds[state.activeChar];
    if (grp && rowId && durationSeconds > 0) {
      const castAt = grp.clock_seconds;
      const { error } = await sb.from('character_spell_effects').insert({
        character_id: rowId, group_id: grp.id, spell_name: hs.spellName,
        cast_at_seconds: castAt, expires_at_seconds: castAt + durationSeconds
      });
      if (error) appAlert('Cast succeeded, but failed to save the duration flag: ' + error.message);
      activeSpellsCache.at = 0;   // General Info's Active Spells shows it straight away
    }
  }
  hardcastState = null;
  closeModal();
  renderMain();
}

// A spellbook entry with nothing in it (the old "Add Spell" added these blank).
function isBlankSpell(sp) {
  return !String(sp.school || '').trim() && !String(sp.name || '').trim() && !String(sp.notes || '').trim();
}

// Spell books are inventory items of type "Spell Book". Each has a bookId,
// and every spellbook entry names the book it is written in (sp.book). A
// book holds spells costing up to SPELL_BOOK_CAPACITY in all.
const SPELL_BOOK_CAPACITY = 450;
const SPELL_BOOK_WEIGHT = 45;
// Books shown closed on the Spells and Inventory pages, by bookId.
let collapsedSpellBooks = new Set();
function newBookId() { return 'bk_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function spellBooks(char) {
  const books = ((char && char.items) || []).filter(it => it.type === 'Spell Book');
  for (const b of books) if (!b.bookId) b.bookId = newBookId();
  return books;
}
function spellsInBook(char, bookId) {
  return (char.spellbook || []).map((sp, idx) => ({ sp, idx })).filter(({ sp }) => sp.book === bookId && !isBlankSpell(sp));
}
function spellBookUsed(char, bookId) {
  return spellsInBook(char, bookId).reduce((sum, { sp }) => sum + (parseFloat(sp.cost) || 0), 0);
}
function spellBookRoom(char, book) { return SPELL_BOOK_CAPACITY - spellBookUsed(char, book.bookId); }
// A character's first spell book, "My First", carried, is made the first time
// it is needed; spells from before spell books existed are written into it.
// Returns whether anything changed.
function ensureSpellBooks(char) {
  if (!char) return false;
  let changed = false;
  let books = spellBooks(char);
  if (!books.length) {
    (char.items = char.items || []).push({ type: 'Spell Book', name: 'My First', qty: 1, weight: SPELL_BOOK_WEIGHT, worth: '', notes: '', location: '', bookId: newBookId() });
    books = spellBooks(char);
    changed = true;
  }
  // a spell book's weight is fixed, whatever is written in it
  for (const b of books) if (parseFloat(b.weight) !== SPELL_BOOK_WEIGHT) { b.weight = SPELL_BOOK_WEIGHT; changed = true; }
  const ids = new Set(books.map(b => b.bookId));
  for (const sp of char.spellbook || []) if (!ids.has(sp.book)) { sp.book = books[0].bookId; changed = true; }
  return changed;
}
// The book a new spell costing `cost` goes in by default: a carried one with
// room for it, else any with room, else none.
function defaultSpellBook(char, cost) {
  const fits = spellBooks(char).filter(b => spellBookRoom(char, b) >= (parseFloat(cost) || 0));
  return fits.find(b => itemOnPerson(char, b)) || fits[0] || null;
}
function toggleSpellBook(bookId) {
  if (collapsedSpellBooks.has(bookId)) collapsedSpellBooks.delete(bookId); else collapsedSpellBooks.add(bookId);
  renderMain();
}

// The Add Spell Book popup (openAddSpellBookModal in modals.js): a name and
// where it's kept, both required.
let spellBookDraft = null;
function confirmAddSpellBook() {
  const char = state.characters[state.activeChar];
  const d = spellBookDraft;
  if (!char || !d || !String(d.name || '').trim()) return;
  (char.items = char.items || []).push({ type: 'Spell Book', name: String(d.name).trim(), qty: 1, weight: SPELL_BOOK_WEIGHT, worth: '', notes: '', location: d.location || '', bookId: newBookId() });
  spellBookDraft = null;
  saveState();
  closeModal();
  renderMain();
}

// The Add Spell popup (openAddSpellModal in modals.js) builds spellDraft:
// pick a school, then a spell; the SP cost comes from the catalog. A school
// with no catalog entries takes a typed name instead (cost 0).
let spellDraft = null;
let addNextSpell = false;
// The spell being edited (its index in char.spellbook), or null when adding.
let editingSpellIdx = null;
// Room in a book for the spell in the popup: an edited spell's own cost
// doesn't count against the book it is already in.
function spellDraftRoom(char, book) {
  const own = editingSpellIdx !== null && (char.spellbook || [])[editingSpellIdx];
  return spellBookRoom(char, book) + (own && own.book === book.bookId ? parseFloat(own.cost) || 0 : 0);
}
function setSpellDraftSchool(school) {
  if (!spellDraft) return;
  spellDraft = { school, name: '', cost: 0, notes: spellDraft.notes || '', book: spellDraft.book || '' };
  renderAddSpellModal();
}
function setSpellDraftName(name, typed) {
  if (!spellDraft) return;
  spellDraft.name = name;
  const def = SPELLS.find(sp => sp.name === name && sp.school === spellDraft.school);
  spellDraft.cost = def ? def.cost : 0;
  if (!typed) renderAddSpellModal();
  else { const btn = document.getElementById('as-add'); if (btn) btn.disabled = !String(name).trim(); }
}
function setSpellDraftBook(bookId) {
  if (!spellDraft) return;
  spellDraft.book = bookId;
  renderAddSpellModal();
}
function confirmAddSpell() {
  const char = state.characters[state.activeChar];
  const d = spellDraft;
  if (!char || !d || !d.school || !String(d.name || '').trim()) return;
  // it has to go in a spell book with room for it
  const book = spellBooks(char).find(b => b.bookId === d.book);
  if (!book || spellDraftRoom(char, book) < (parseFloat(d.cost) || 0)) return;
  if (!char.spellbook) char.spellbook = [];
  const entry = { school: d.school, name: String(d.name).trim(), cost: d.cost || 0, notes: d.notes || '', book: book.bookId };
  const editing = editingSpellIdx !== null && char.spellbook[editingSpellIdx];
  if (editing) Object.assign(char.spellbook[editingSpellIdx], entry);
  else char.spellbook.push(entry);
  spellDraft = null;
  editingSpellIdx = null;
  saveState();
  renderSpellModule();
  if (!editing && addNextSpell) { openAddSpellModal({ keepAddNext: true, justAdded: d.name }); return; }
  closeModal();
}

function updateSpell(idx, field, value) {
  const char = state.characters[state.activeChar];
  if (!char || !char.spellbook || !char.spellbook[idx]) return;
  char.spellbook[idx][field] = value;
  saveState();
  renderSpellModule();
}

async function removeSpell(idx) {
  const char = state.characters[state.activeChar];
  if (!char || !char.spellbook || !char.spellbook[idx]) return;
  if (!await appConfirm(`Remove "${char.spellbook[idx].name || 'this spell'}" from the spellbook?`)) return;
  char.spellbook.splice(idx, 1);
  saveState();
  renderSpellModule();
}

// The Settings popup (openSettingsModal): saves, then redraws the page behind it.
function setCharSetting(key, on) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  if (key === 'collegium') { updateHPState('system', on ? 'collegium' : 'standard'); return; }
  if (key === 'collegiumOnCombat') {
    if (on) delete char.hideCollegiumOnCombat; else char.hideCollegiumOnCombat = true;
    saveState();
    if (state.activeView === 'combat') renderCombatModule();
  }
  if (key === 'hideOverview') {
    if (on) char.hideOverview = true; else delete char.hideOverview;
    saveState();
    if (on && state.activeView === 'overview' && !state.activeSkillId) showOverview(); else renderSidebar();
  }
  if (key === 'useNickname') {
    if (on) char.useNickname = true; else delete char.useNickname;
    saveState();
    renderApp();
    return;
  }
  if (key === 'hideSidebarSkills') {
    if (on) char.hideSidebarSkills = true; else delete char.hideSidebarSkills;
    saveState();
    renderSidebar();
  }
}

function updateHPState(field, value) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  if (char.playGroupId) {
    const grp = myGroups.find(g => g.id === char.playGroupId);
    if (grp) settleCharacterRecovery(char, grp.clock_seconds, {});
  }
  if (!char.hpState) char.hpState = {};
  char.hpState[field] = (field === 'system') ? value : (parseFloat(value) || 0);
  saveState();
  // The HP system is set in Settings (or on the Combat page); current HP on the Combat page
  if (state.activeView === 'combat') renderCombatModule(); else if (state.activeView === 'general') renderGeneralModule();
}

function updateWeaponField(idx, field, value) {
  const char = state.characters[state.activeChar];
  if (!char || !char.items || !char.items[idx]) return;
  char.items[idx][field] = value;
  saveState();
  renderCombatModule();
}

// The Inventory's In Use tick: a weapon or shield in hand, armor worn. What
// can be in hand at once is checked first (see wieldingProblem).
function setItemInUse(idx, checked) {
  const char = state.characters[state.activeChar];
  const it = char && char.items && char.items[idx];
  if (!it) return;
  if (it.type === 'Armor') it.worn = !!checked;
  else if (it.type === 'Magic Item') { if (checked) delete it.inUse; else it.inUse = false; }
  else {
    if (checked) {
      const inHand = char.items.filter(o => o !== it && (o.type === 'Weapon' || o.type === 'Shield') && itemInUse(char, o)).concat([it]);
      const problem = wieldingProblem(inHand);
      if (problem) { appAlert(problem + ' Untick something else first.'); renderInventoryModule(); return; }
    }
    it.wielded = !!checked;
  }
  saveState();
  renderInventoryModule();
}

function selectWeaponModel(idx, weaponName) {
  const char = state.characters[state.activeChar];
  if (!char || !char.items || !char.items[idx]) return;
  applyWeaponModel(char.items[idx], weaponName);
  saveState();
  renderInventoryModule();
}

function selectCoinType(idx, coinName) {
  const char = state.characters[state.activeChar];
  if (!char || !char.items || !char.items[idx]) return;
  applyCoinType(char.items[idx], coinName);
  saveState();
  renderInventoryModule();
}

function selectAmmoType(idx, ammoName) {
  const char = state.characters[state.activeChar];
  if (!char || !char.items || !char.items[idx]) return;
  applyAmmoType(char.items[idx], ammoName);
  saveState();
  renderInventoryModule();
}

function selectShieldType(idx, shieldName) {
  const char = state.characters[state.activeChar];
  if (!char || !char.items || !char.items[idx]) return;
  applyShieldType(char.items[idx], shieldName);
  saveState();
  renderInventoryModule();
}

function selectBasicItem(idx, itemName) {
  const char = state.characters[state.activeChar];
  if (!char || !char.items || !char.items[idx]) return;
  applyBasicItem(char.items[idx], itemName);
  saveState();
  renderInventoryModule();
}

async function removeItem(idx) {
  const char = state.characters[state.activeChar];
  if (!char || !char.items || !char.items[idx]) return;
  const it = char.items[idx];
  if (it._groupItem) { appAlert("This is the group's item. Unassign or delete it on the Group Inventory page."); return; }
  // a spell book takes the spells written in it along with it
  const inBook = it.type === 'Spell Book' && it.bookId ? spellsInBook(char, it.bookId) : [];
  if (!await appConfirm(inBook.length ? `Delete the spell book "${it.name || 'this book'}" and the ${inBook.length} spell${inBook.length === 1 ? '' : 's'} in it?` : `Delete "${it.name || 'this item'}" from the inventory?`)) return;
  char.items.splice(idx, 1);
  if (inBook.length) char.spellbook = (char.spellbook || []).filter(sp => sp.book !== it.bookId);
  saveState();
  renderInventoryModule();
}

function updateAttr(attr, value) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  if (!char.attrs) char.attrs = {};
  char.attrs[attr] = parseInt(value) || 0;
  saveState();
}

function updateSkill(skillId, field, value) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const si = (char.skills || []).find(s => s.id === skillId);
  if (!si) return;
  const wasZero = !si.rawXP || parseFloat(si.rawXP) === 0;
  if (field === 'rawXP' && char.unspentInitialExp > 0) {
    const delta = (parseFloat(value) || 0) - (parseFloat(si.rawXP) || 0);
    if (delta > 0) char.unspentInitialExp = Math.max(0, char.unspentInitialExp - delta);
  }
  si[field] = value;
  // A skill's GuildSchool carries down to all of its sub-skills
  if (field === 'guildName') {
    const subs = skillDescendantIds(skillId, char.skills || []);
    for (const s of char.skills || []) if (subs.has(s.id)) s.guildName = value;
  }
  if (field === 'rawXP' && wasZero && parseFloat(value) > 0 && !si.dropdownOnly) {
    autoPopulateDropdownChildren(char, si);
  }
  saveState();
  renderSkillModule(skillId);
  renderSidebar();
}

// Unallocated Experience Points (General Info): char.unallocatedXP, by kind.
const UNALLOCATED_XP_KINDS = [['hp', 'HP'], ['protection', 'Protection'], ['spell', 'Spell'], ['skill', 'Skill'], ['combat', 'Combat'], ['general', 'General'], ['other', 'Other']];
function setUnallocatedXP(key, input) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const cur = (char.unallocatedXP || {})[key] || 0;
  const v = xpFromInput(input.value, cur);
  if (v === null) { input.value = cur; return; }
  char.unallocatedXP = { ...(char.unallocatedXP || {}), [key]: v };
  input.value = v;
  saveState();
}
// A spell's experience, when its success roll is confirmed: 3 for a failure,
// 3 × the points spent on it for a success (into Unallocated Spell XP).
function addSpellCastXP(char, success, spent) {
  if (!char) return 0;
  const add = success ? 3 * (parseFloat(spent) || 0) : 3;
  const cur = parseFloat((char.unallocatedXP || {}).spell) || 0;
  char.unallocatedXP = { ...(char.unallocatedXP || {}), spell: Math.round((cur + add) * 100) / 100 };
  return add;
}

// The Raw XP box takes a sum: "100+50" is 150, "100-20" is 80, and a missing
// number counts as 0 ("100+" is 100). Starting with + or - adds to (or takes
// off) what was there: "+50" on 100 is 150. Returns null if it isn't a sum.
function xpFromInput(text, current) {
  let s = String(text || '').replace(/\s+/g, '');
  if (!s) return 0;
  if (!/^[+-]?[0-9.]*([+-][0-9.]*)*$/.test(s)) return null;
  if (/^[+-]/.test(s)) s = (parseFloat(current) || 0) + s;
  let total = 0;
  for (const m of s.matchAll(/([+-]?)([0-9.]*)/g)) {
    if (!m[0]) continue;
    const n = m[2] === '' ? 0 : parseFloat(m[2]);
    if (isNaN(n)) return null;
    total += m[1] === '-' ? -n : n;
  }
  return Math.round(total * 100) / 100;
}
function setSkillXP(skillId, input) {
  const char = state.characters[state.activeChar];
  const si = char && (char.skills || []).find(s => s.id === skillId);
  if (!si) return;
  const v = xpFromInput(input.value, si.rawXP);
  if (v === null) { input.value = si.rawXP || 0; return; }
  updateSkill(skillId, 'rawXP', Math.max(0, v));
}

function updateRoll(skillId, idx, value) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const si = (char.skills || []).find(s => s.id === skillId);
  if (!si) return;
  if (!si.rolls) si.rolls = Array(20).fill('');
  si.rolls[idx] = value === '' ? '' : parseInt(value) || 0;
  saveState();
  // Re-render just the computed summary without full re-render
  renderSkillModule(skillId);
  renderSidebar();
}

function rollLevelSlot(skillId, idx) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const si = (char.skills || []).find(s => s.id === skillId);
  if (!si) return;
  const def = findSkillDef(si.skillName);
  if (!def || !def.per_level) return;
  updateRoll(skillId, idx, rollDiceExpr(def.per_level));
}

function rollAllEmptyLevels(skillId) {
  const char = state.characters[state.activeChar];
  if (!char) return;
  const si = (char.skills || []).find(s => s.id === skillId);
  if (!si) return;
  const def = findSkillDef(si.skillName);
  if (!def || !def.per_level) return;
  if (!si.rolls) si.rolls = Array(20).fill('');
  // Only fill slots up to the skill's current level -- higher slots aren't earned yet.
  const level = Math.min(20, computeSkillValues(si, char, char.skills || []).level);
  for (let i = 0; i < level; i++) {
    if (si.rolls[i] === '' || si.rolls[i] === undefined) si.rolls[i] = rollDiceExpr(def.per_level);
  }
  saveState();
  renderSkillModule(skillId);
  renderSidebar();
}

// A skill's parent among the character's skills: the skill it is linked to
// (parentSkillId), else its parent in the skill catalog, else -- for a
// weapon-bound skill like "Attack versus (Basic Pole Weapons)" -- the skill
// it is bound to. Same idea as the sidebar's nesting, across all types.
function skillParentInstanceId(si, skills) {
  if (si.parentSkillId && skills.some(s => s.id === si.parentSkillId)) return si.parentSkillId;
  const def = findSkillDef(si.skillName);
  const name = def && def.templated ? si.binding : def && def.parent;
  const want = String(name || '').trim().toLowerCase();
  if (!want) return null;
  const parent = skills.find(s => s.id !== si.id && String(s.skillName || '').trim().toLowerCase() === want);
  return parent ? parent.id : null;
}

// Every skill under skillId, all the way down.
function skillDescendantIds(skillId, skills) {
  const found = new Set();
  let added = true;
  while (added) {
    added = false;
    for (const s of skills) {
      if (found.has(s.id) || s.id === skillId) continue;
      const p = skillParentInstanceId(s, skills);
      if (p === skillId || found.has(p)) { found.add(s.id); added = true; }
    }
  }
  return found;
}

// Removing a skill removes all of its sub-skills with it.
async function deleteSkill(skillId) {
  const char = state.characters[state.activeChar];
  const skills = (char && char.skills) || [];
  const si = skills.find(s => s.id === skillId);
  if (!si) return;
  const subs = skillDescendantIds(skillId, skills);
  const subNames = skills.filter(s => subs.has(s.id)).map(s => s.skillName + (s.binding ? ` (${s.binding})` : ''));
  const msg = subNames.length
    ? `Remove ${si.skillName} and its ${subNames.length} sub-skill${subNames.length === 1 ? '' : 's'}?\n\n${subNames.join('\n')}`
    : `Remove ${si.skillName}?`;
  if (!await appConfirm(msg)) return;
  char.skills = skills.filter(s => s.id !== skillId && !subs.has(s.id));
  saveState();
  showOverview();
}

// Asks with appConfirm, then deletes the row in Supabase first, and only
// drops the character here once that worked: before, a failed delete went
// unnoticed and the character came back on the next load. A delete Supabase
// refuses (an error, or no row removed) leaves the character in place and
// says why.
async function deleteChar() {
  const char = state.characters[state.activeChar];
  if (!char) { appAlert('Select a character to delete first.'); return; }
  if (!await appConfirm(`Delete "${char.name || 'this character'}"? This cannot be undone.`, 'Delete')) return;
  const appId = state.activeChar;
  // a character saved moments ago may still be on its way to Supabase
  while (flushBusy) await new Promise(r => setTimeout(r, 100));
  if (saveStateTimer) { clearTimeout(saveStateTimer); saveStateTimer = null; await flushCharactersToSupabase(); }
  const rowId = charRowIds[appId];
  if (rowId) {
    const { data, error } = await sb.from('characters').delete().eq('id', rowId).select('id');
    if (error || !data || !data.length) {
      console.error('Delete failed for', appId, error || 'no row deleted');
      openModal(`<h3>Delete Character</h3><div class="warn">Could not delete this character${error ? ': ' + escapeHtml(error.message) : ' (the server did not remove it)'}. It has not been deleted.</div><div class="modal-actions"><button class="btn btn-dim" onclick="closeModal()">OK</button></div>`);
      return;
    }
  }
  delete state.characters[appId];
  delete charRowIds[appId];
  delete savedCharJson[appId];
  state.activeChar = null;
  state.activeSkillId = null;
  try { localStorage.removeItem('gs_active_char'); } catch (e) {}
  renderApp();
  document.getElementById('main').innerHTML = '<div class="note placeholder">Character deleted.</div>';
  document.getElementById('sidebar').innerHTML = '<div class="note placeholder">Select or create a character</div>';
}

function openTransferOwnershipModal() {
  const char = state.characters[state.activeChar];
  if (!char) { appAlert('Select a character first.'); return; }
  openModal(`
    <h3>Transfer Ownership</h3>
    <div class="warn">You will lose access to "${escapeHtml(char.name || 'this character')}" once transferred — the new owner gets full control, and you won't be able to see or edit it anymore (unless you're an admin).</div>
    <div class="form-group" style="margin-bottom:8px"><label>New Owner's Email</label><input class="w-full" id="transfer-email"  type="email"></div>
    <div id="transfer-status" style="font-size:calc(12px * var(--fs));color:var(--red-b);margin-bottom:8px;display:none"></div>
    <div class="modal-actions"><button class="btn btn-dim" onclick="closeModal()">Cancel</button><button class="btn btn-red" onclick="confirmTransferOwnership()">Transfer</button></div>`);
}

async function confirmTransferOwnership() {
  const appId = state.activeChar;
  const char = state.characters[appId];
  const rowId = charRowIds[appId];
  if (!char || !rowId) return;
  const email = document.getElementById('transfer-email').value.trim();
  const statusEl = document.getElementById('transfer-status');
  statusEl.style.display = 'none';
  if (!email) return;
  if (!await appConfirm(`Really transfer "${char.name || 'this character'}" to ${email}? This can't be undone by you -- only an admin could reverse it.`)) return;
  const { error } = await sb.rpc('transfer_character_ownership', { p_character_id: rowId, p_new_owner_email: email });
  if (error) {
    statusEl.textContent = 'Failed to transfer: ' + error.message;
    statusEl.style.display = 'block';
    return;
  }
  delete state.characters[appId];
  delete charRowIds[appId];
  state.activeChar = null;
  state.activeSkillId = null;
  closeModal();
  renderApp();
  document.getElementById('main').innerHTML = '<div class="note placeholder">Character transferred.</div>';
  document.getElementById('sidebar').innerHTML = '<div class="note placeholder">Select or create a character</div>';
}
