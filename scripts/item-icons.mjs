// PF2E — scripts/item-icons.mjs
// Picks a painted icon for an item whose stored icon is missing or one of the generic placeholders.
// Pure module: used by the sheets and by tools/apply-item-icons.mjs.
import { getItemType } from './utils.mjs';

const ROOT = '/marketplace/rulesets/pf2e/assets/icons/';

// Remaster spell name → icon of the spell it corresponds to
const SPELL_ALIASES = {
  'acid-grip': 'acid-arrow', 'blazing-bolt': 'scorching-ray', 'breathe-fire': 'burning-hands', 'bless': 'bless',
  'caustic-blast': 'acid-splash', 'charm': 'charm-person', 'chilling-darkness': 'darkness', 'cleanse-affliction': 'lesser-restoration',
  'clear-mind': 'greater-restoration', 'create-food': 'create-food-and-water', 'create-water': 'create-or-destroy-water', 'cursed-metamorphosis': 'polymorph',
  'daze': 'mind-spike', 'divine-lance': 'guiding-bolt', 'divine-wrath': 'flame-strike', 'dizzying-colors': 'color-spray',
  'dominate': 'dominate-person', 'dehydrate': 'blight', 'detonate-magic': 'dispel-magic', 'dispelling-globe': 'globe-of-invulnerability',
  'divine-decree': 'divine-word', 'divine-immolation': 'flame-strike', 'ectoplasmic-expulsion': 'magic-jar', 'eclipse-burst': 'sunburst',
  'electric-arc': 'shocking-grasp', 'enfeeble': 'ray-of-enfeeblement', 'enlarge': 'enlarge-reduce', 'shrink': 'enlarge-reduce',
  'environmental-endurance': 'protection-from-energy', 'execute': 'power-word-kill', 'falling-stars': 'meteor-swarm', 'figment': 'minor-illusion',
  'floating-flame': 'flaming-sphere', 'force-barrage': 'magic-missile', 'force-cage': 'forcecage', 'frostbite': 'ray-of-frost',
  'gecko-grip': 'spider-climb', 'gentle-landing': 'feather-fall', 'gust-of-wind': 'gust-of-wind', 'heatvision': 'darkvision',
  'holy-light': 'sunbeam', 'howling-blizzard': 'cone-of-cold', 'humanoid-form': 'alter-self', 'ignition': 'produce-flame',
  'illusory-creature': 'major-image', 'illusory-disguise': 'disguise-self', 'illusory-object': 'silent-image', 'illusory-scene': 'mirage-arcane',
  'infuse-vitality': 'divine-favor', 'interplanar-teleport': 'plane-shift', 'invisibility-cloak': 'greater-invisibility', 'laughing-fit': 'hideous-laughter',
  'liberating-command': 'freedom-of-movement', 'mountain-resilience': 'stoneskin', 'moment-of-renewal': 'mass-heal', 'mystic-armor': 'mage-armor',
  'mind-reading': 'detect-thoughts', 'mind-probe': 'detect-thoughts', 'never-mind': 'feeblemind', 'noise-blast': 'shatter',
  'oaken-resilience': 'barkskin', 'object-reading': 'identify', 'one-with-plants': 'tree-stride', 'one-with-stone': 'meld-into-stone',
  'paralyze': 'hold-person', 'peaceful-bubble': 'sanctuary', 'peaceful-rest': 'gentle-repose', 'petrify': 'flesh-to-stone', 'phase-bolt': 'chromatic-orb',
  'planar-palace': 'magnificent-mansion', 'planar-seal': 'forbiddance', 'protection': 'protection-from-evil-and-good', 'quandary': 'maze',
  'revival': 'true-resurrection', 'rewrite-memory': 'modify-memory', 'ring-the-bell': 'thaumaturgy', 'runic-body': 'enhance-ability', 'runic-weapon': 'magic-weapon',
  'scouting-eye': 'arcane-eye', 'share-life': 'warding-bond', 'see-the-unseen': 'see-invisibility', 'slither': 'black-tentacles',
  'soothe': 'healing-word', 'sound-body': 'lesser-restoration', 'speak-with-stones': 'stone-shape', 'spiritual-armament': 'spiritual-weapon',
  'spiritual-guardian': 'guardian-of-faith', 'stabilize': 'spare-the-dying', 'status': 'warding-bond', 'stupefy': 'confusion', 'sure-footing': 'freedom-of-movement',
  'sure-strike': 'true-strike', 'tailwind': 'longstrider', 'tangle-vine': 'ensnaring-strike', 'telekinetic-hand': 'mage-hand',
  'telekinetic-projectile': 'telekinesis', 'telekinetic-haul': 'telekinesis', 'telepathy': 'telepathic-bond', 'thunderstrike': 'call-lightning', 'timber': 'spike-growth',
  'translocate': 'dimension-door', 'truesight': 'true-seeing', 'truespeech': 'tongues', 'translate': 'comprehend-languages', 'uncontrollable-dance': 'irresistible-dance',
  'unfettered-movement': 'freedom-of-movement', 'vampiric-feast': 'vampiric-touch', 'vampiric-maiden': 'vampiric-touch', 'vision-of-death': 'phantasmal-killer',
  'vitality-lash': 'sacred-flame', 'void-warp': 'chill-touch', 'volcanic-eruption': 'fire-storm', 'wail-of-the-banshee': 'weird',
  'wails-of-the-damned': 'weird', 'warp-mind': 'confusion', 'water-breathing': 'water-breathing', 'marvelous-mount': 'phantom-steed',
  'bind-undead': 'animate-dead', 'summon-undead': 'animate-dead', 'summon-elemental': 'conjure-elemental', 'summon-fey': 'conjure-fey',
  'summon-celestial': 'conjure-celestial', 'summon-animal': 'conjure-animals', 'summon-plant-or-fungus': 'conjure-woodland-beings',
  'summon-construct': 'animate-objects', 'summon-fiend': 'gate', 'summon-entity': 'gate', 'boost-eidolon': 'enlarge-reduce',
  'evolution-surge': 'enhance-ability', 'reinforce-eidolon': 'shield-of-faith', 'extend-boost': 'haste',
};

// Spell trait or damage type → icons that show it, most telling first. The name picks one of them.
const SPELL_THEMES = [
  ['summon', ['conjure-animals', 'conjure-elemental', 'conjure-fey', 'conjure-celestial', 'planar-ally']],
  ['incarnate', ['conjure-celestial', 'conjure-elemental', 'gate', 'planar-ally']],
  ['healing', ['cure-wounds', 'healing-word', 'mass-cure-wounds', 'heal', 'prayer-of-healing', 'mass-healing-word', 'power-word-heal', 'aura-of-life']],
  ['teleportation', ['misty-step', 'dimension-door', 'teleport', 'teleportation-circle', 'word-of-recall', 'plane-shift']],
  ['polymorph', ['polymorph', 'shapechange', 'true-polymorph', 'animal-shapes', 'alter-self']],
  ['morph', ['alter-self', 'enhance-ability', 'enlarge-reduce', 'barkskin']],
  ['fire', ['fireball', 'fire-bolt', 'burning-hands', 'flame-blade', 'fire-storm', 'wall-of-fire', 'incendiary-cloud', 'flame-strike', 'fire-shield', 'hellish-rebuke', 'searing-smite']],
  ['cold', ['cone-of-cold', 'ice-storm', 'ray-of-frost', 'ice-knife', 'freezing-sphere', 'sleet-storm', 'wall-of-ice']],
  ['electricity', ['lightning-bolt', 'call-lightning', 'chain-lightning', 'shocking-grasp', 'storm-of-vengeance']],
  ['acid', ['acid-arrow', 'acid-splash', 'vitriolic-sphere']],
  ['poison', ['poison-spray', 'cloudkill', 'stinking-cloud', 'ray-of-sickness']],
  ['sonic', ['thunderwave', 'shatter', 'dissonant-whispers', 'vicious-mockery']],
  ['sleep', ['sleep']],
  ['dream', ['dream']],
  ['fear', ['fear', 'phantasmal-killer', 'weird', 'eyebite']],
  ['death', ['finger-of-death', 'circle-of-death', 'power-word-kill']],
  ['curse', ['bestow-curse', 'hex', 'bane', 'eyebite']],
  ['hex', ['hex', 'bestow-curse', 'eyebite', 'bane']],
  ['disease', ['contagion', 'ray-of-sickness', 'insect-plague']],
  ['composition', ['heroism', 'compulsion', 'enthrall', 'dissonant-whispers', 'beacon-of-hope', 'calm-emotions']],
  ['illusion', ['minor-illusion', 'major-image', 'silent-image', 'mirror-image', 'phantasmal-force', 'programmed-illusion', 'hypnotic-pattern', 'seeming', 'project-image']],
  ['darkness', ['darkness', 'black-tentacles', 'hallucinatory-terrain']],
  ['shadow', ['darkness', 'pass-without-trace', 'black-tentacles', 'mislead']],
  ['light', ['light', 'daylight', 'sunbeam', 'sunburst', 'faerie-fire', 'dancing-lights', 'starry-wisp', 'moonbeam']],
  ['holy', ['holy-aura', 'sacred-flame', 'divine-smite', 'shining-smite']],
  ['void', ['blight', 'inflict-wounds', 'harm', 'vampiric-touch', 'chill-touch', 'circle-of-death']],
  ['vitality', ['sacred-flame', 'divine-favor', 'guiding-bolt', 'beacon-of-hope', 'aura-of-life']],
  ['spirit', ['spirit-guardians', 'spiritual-weapon', 'guardian-of-faith', 'divine-smite', 'magic-jar']],
  ['plant', ['entangle', 'spike-growth', 'plant-growth', 'wall-of-thorns', 'druidcraft', 'ensnaring-strike', 'speak-with-plants', 'goodberry']],
  ['wood', ['shillelagh', 'barkskin', 'tree-stride', 'wall-of-thorns', 'plant-growth', 'awaken', 'entangle']],
  ['fungus', ['spike-growth', 'stinking-cloud', 'contagion']],
  ['metal', ['blade-barrier', 'heat-metal', 'magic-weapon', 'spiritual-weapon', 'cloud-of-daggers', 'arcane-sword']],
  ['earth', ['move-earth', 'stone-shape', 'earthquake', 'wall-of-stone', 'stoneskin', 'meld-into-stone']],
  ['water', ['control-water', 'tsunami', 'create-or-destroy-water', 'water-walk', 'water-breathing', 'fog-cloud']],
  ['air', ['gust-of-wind', 'wind-wall', 'wind-walk', 'fly', 'levitate', 'control-weather', 'gaseous-form']],
  ['force', ['magic-missile', 'shield', 'wall-of-force', 'resilient-sphere', 'arcane-hand', 'forcecage']],
  ['scrying', ['scrying', 'clairvoyance', 'arcane-eye']],
  ['prediction', ['augury', 'divination', 'foresight']],
  ['detection', ['detect-magic', 'see-invisibility', 'locate-creature', 'find-the-path', 'detect-thoughts']],
  ['fortune', ['foresight', 'guidance', 'true-strike']],
  ['misfortune', ['bane', 'bestow-curse', 'hex']],
  ['extradimensional', ['rope-trick', 'magnificent-mansion', 'demiplane', 'maze']],
  ['linguistic', ['tongues', 'command', 'message', 'comprehend-languages', 'sending', 'illusory-script']],
  ['emotion', ['calm-emotions', 'heroism', 'charm-person', 'suggestion', 'compulsion', 'enthrall']],
  ['mental', ['mind-spike', 'confusion', 'suggestion', 'detect-thoughts', 'dominate-person', 'telepathic-bond', 'befuddlement', 'mind-blank']],
  ['bleed', ['inflict-wounds', 'vampiric-touch']],
  ['slashing', ['blade-barrier', 'arcane-sword', 'magic-weapon']],
  ['piercing', ['spike-growth', 'ensnaring-strike', 'ice-knife', 'arcane-sword']],
  ['bludgeoning', ['telekinesis', 'arcane-hand', 'earthquake', 'spiritual-weapon']],
  ['auditory', ['dissonant-whispers', 'message', 'command']],
  ['aura', ['magic-circle', 'holy-aura', 'spirit-guardians']],
];
// Words in the name, for spells without a telling trait
const SPELL_WORDS = [
  [/shield|ward|armor|protect|aegis|guard/, ['shield', 'shield-of-faith', 'mage-armor', 'warding-bond', 'guards-and-wards', 'protection-from-energy']],
  [/weapon|strike|blade|sword|arrow/, ['magic-weapon', 'true-strike', 'arcane-sword', 'divine-smite', 'hunter-s-mark']],
  [/time|haste|speed|step|stride|jump|leap|dash/, ['haste', 'longstrider', 'jump', 'expeditious-retreat', 'time-stop']],
  [/eye|sight|see|vision|sense/, ['see-invisibility', 'true-seeing', 'darkvision', 'arcane-eye']],
  [/animal|beast|companion|familiar|eidolon/, ['animal-friendship', 'find-familiar', 'speak-with-animals', 'beast-sense', 'dominate-beast']],
  [/life|soul|spirit|ghost/, ['false-life', 'death-ward', 'magic-jar', 'speak-with-dead']],
  [/wall|dome|sphere|prison|cage/, ['prismatic-wall', 'wall-of-force', 'resilient-sphere', 'forcecage']],
  [/bless|holy|divine|faith|god/, ['bless', 'divine-favor', 'hallow', 'commune', 'aid']],
];
const SPELL_DEFAULT = ['arcanist-s-magic-aura', 'prestidigitation', 'magic-circle', 'glyph-of-warding', 'symbol', 'sorcerous-burst', 'prismatic-spray', 'wish', 'contingency', 'legend-lore', 'thaumaturgy', 'elementalism'];

const E = 'equipment/';
const M = 'magic-items/';
// PF2e base item or weapon/armor group → icon
const BASE_ICONS = {
  'battle-axe': 'battleaxe', 'bastard-sword': 'longsword', 'bo-staff': 'quarterstaff', staff: 'quarterstaff', 'explorers-clothing': 'clothes-travelers',
  'full-plate': 'plate-armor', 'half-plate': 'half-plate-armor', 'splint-mail': 'splint-armor', 'scroll-robes': 'robe', gi: 'robe', 'leather-lamellar': 'studded-leather-armor',
  'wooden-breastplate': 'breastplate', 'lamellar-breastplate': 'breastplate', 'hellknight-plate': 'plate-armor', 'hellknight-half-plate': 'half-plate-armor', 'hellknight-breastplate': 'breastplate',
  crossbow: 'light-crossbow', 'composite-shortbow': 'shortbow', 'composite-longbow': 'longbow', longspear: 'pike', 'light-mace': 'mace', 'war-flail': 'flail', 'spiked-chain': 'chain',
  'meteor-hammer': 'flail', scythe: 'sickle', greatpick: 'war-pick', pick: 'war-pick', 'light-pick': 'war-pick', 'throwing-knife': 'dagger', kukri: 'dagger', katana: 'longsword', hatchet: 'handaxe',
  'dueling-pistol': 'pistol', 'flintlock-pistol': 'pistol', 'hand-cannon': 'pistol', pepperbox: 'pistol', 'dragon-mouth-pistol': 'pistol', bola: 'net', gauntlet: '../magic-items/gauntlets-of-ogre-power', 'spiked-gauntlet': '../magic-items/gauntlets-of-ogre-power',
  arrows: 'arrows', bolts: 'bolts', 'sling-bullets': 'bullets-sling-20', 'blowgun-darts': 'needles', 'alchemical-bomb': 'alchemists-fire',
};
const GROUP_ICONS = {
  club: 'club', bomb: 'alchemists-fire', sword: 'longsword', firearm: 'musket', knife: 'dagger', flail: 'flail', spear: 'spear', polearm: 'halberd', axe: 'battleaxe', bow: 'longbow',
  brawling: '../magic-items/gauntlets-of-ogre-power', hammer: 'warhammer', dart: 'dart', crossbow: 'heavy-crossbow', sling: 'sling', pick: 'war-pick', shield: 'shield',
  plate: 'plate-armor', leather: 'leather-armor', chain: 'chain-mail', cloth: 'padded-armor', composite: 'scale-mail', wood: 'hide-armor', skeletal: 'scale-mail',
};
// Words in an item's name, then its usage → icons. First match wins.
const ITEM_WORDS = [
  [/\bwand\b/, ['wand-of-the-war-mage-1', 'wand-of-wonder', 'wand-of-fireballs', 'wand-of-binding', 'wand-of-secrets', 'wand-of-polymorph', 'wand-of-magic-missiles'].map((i) => M + i)],
  [/\bscroll|missive|note\b/, ['spell-scroll-1st-level', 'spell-scroll-3rd-level', 'spell-scroll-5th-level'].map((i) => M + i)],
  [/healing potion|elixir of life|soothing tonic|life/, ['potion-of-healing', 'potion-of-greater-healing', 'elixir-of-health'].map((i) => M + i)],
  [/acid/, [E + 'acid']], [/fire|flame|blaze|lava|ember/, [E + 'alchemists-fire', M + 'potion-of-giant-strength-fire', M + 'necklace-of-fireballs']],
  [/antidote|antiplague|vaccine|suppressant/, [E + 'antitoxin', M + 'periapt-of-proof-against-poison']],
  [/mutagen|serum/, ['potion-of-growth', 'potion-of-heroism', 'potion-of-speed', 'potion-of-diminution', 'potion-of-giant-strength-hill'].map((i) => M + i)],
  [/potion|elixir|tonic|brew|draught|syrup/, ['potion-of-resistance', 'potion-of-vitality', 'potion-of-flying', 'potion-of-climbing', 'potion-of-invulnerability', 'potion-of-mind-reading', 'potion-of-longevity'].map((i) => M + i)],
  [/poison|venom|toxin/, [E + 'poison-basic', M + 'potion-of-poison']],
  [/\boil|salve|unguent|liniment|poultice|coating/, [M + 'oil-of-slipperiness', M + 'oil-of-sharpness', M + 'oil-of-etherealness', E + 'oil']],
  [/snare|trap/, [E + 'hunting-trap', E + 'caltrops', E + 'net']],
  [/dust|powder|salts/, ['dust-of-disappearance', 'dust-of-dryness', 'dust-of-sneezing-and-choking'].map((i) => M + i)],
  [/\bring\b/, ['ring-of-protection', 'ring-of-evasion', 'ring-of-spell-storing', 'ring-of-resistance', 'ring-of-warmth', 'ring-of-free-action', 'ring-of-telekinesis', 'ring-of-the-ram'].map((i) => M + i)],
  [/cloak|cape|mantle/, ['cloak-of-protection', 'cloak-of-elvenkind', 'cloak-of-displacement', 'cape-of-the-mountebank', 'cloak-of-the-bat', 'cloak-of-invisibility'].map((i) => M + i)],
  [/boots|shoes|slippers|sandals/, ['boots-of-elvenkind', 'boots-of-speed', 'boots-of-striding-and-springing', 'boots-of-levitation', 'slippers-of-spider-climbing', 'winged-boots'].map((i) => M + i)],
  [/gloves|gauntlet/, ['gloves-of-thievery', 'gloves-of-missile-snaring', 'gauntlets-of-ogre-power', 'gloves-of-swimming-and-climbing'].map((i) => M + i)],
  [/goggles|lens|spectacles|monocle|\beyes?\b/, ['goggles-of-night', 'eyes-of-the-eagle', 'eyes-of-minute-seeing', 'eyes-of-charming'].map((i) => M + i)],
  [/crown|circlet|headband|diadem/, ['circlet-of-blasting', 'headband-of-intellect'].map((i) => M + i)],
  [/helm|\bhat\b|hood|mask/, ['helm-of-telepathy', 'hat-of-disguise', 'helm-of-brilliance', 'helm-of-comprehending-languages', 'hat-of-many-spells'].map((i) => M + i)],
  [/robe/, ['robe-of-stars', 'robe-of-the-archmagi', 'robe-of-eyes', 'robe-of-scintillating-colors'].map((i) => M + i)],
  [/necklace|amulet|pendant|locket|medallion|collar|charm|talisman|brooch|badge|emblem/, ['amulet-of-health', 'medallion-of-thoughts', 'periapt-of-health', 'necklace-of-prayer-beads', 'amulet-of-the-planes', 'brooch-of-shielding', 'scarab-of-protection'].map((i) => M + i)],
  [/bracer|bracelet|armband/, ['bracers-of-defense', 'bracers-of-archery'].map((i) => M + i)],
  [/belt|sash|baldric|bandolier/, ['belt-of-dwarvenkind', 'belt-of-giant-strength-hill', 'belt-of-giant-strength-fire'].map((i) => M + i)],
  [/aeon stone|ioun/, ['ioun-stone-of-agility', 'ioun-stone-of-insight', 'ioun-stone-of-protection', 'ioun-stone-of-mastery', 'ioun-stone-of-reserve', 'ioun-stone-of-strength'].map((i) => M + i)],
  [/wayfinder|compass/, [E + 'navigators-tools']], [/lantern/, [E + 'lantern-hooded', E + 'lantern-bullseye', M + 'lantern-of-revealing']], [/torch/, [E + 'torch']], [/candle/, [E + 'candle', M + 'candle-of-invocation']],
  [/\btome|book|grimoire|manual|codex|thesis/, ['tome-of-understanding', 'tome-of-clear-thought', 'manual-of-golems', 'manual-of-bodily-health', 'tome-of-leadership-and-influence'].map((i) => M + i)],
  [/mirror/, [M + 'mirror-of-life-trapping', E + 'mirror']], [/horn/, [M + 'horn-of-blasting', E + 'musical-instrument-horn']], [/drum/, [E + 'musical-instrument-drum']],
  [/lute|harp|lyre|violin|instrument/, [E + 'musical-instrument-lute', E + 'musical-instrument-lyre', E + 'musical-instrument-viol']], [/flute|pipes/, [E + 'musical-instrument-flute', M + 'pipes-of-haunting']], [/bell|chime/, [E + 'bell', M + 'chime-of-opening']],
  [/figurine|doll|statuette/, ['figurine-of-wondrous-power-silver-raven', 'figurine-of-wondrous-power-onyx-dog', 'figurine-of-wondrous-power-golden-lions', 'figurine-of-wondrous-power-bronze-griffon'].map((i) => M + i)],
  [/\borb|crystal|sphere/, [M + 'crystal-ball', E + 'arcane-focus-crystal', E + 'arcane-focus-orb', M + 'dragon-orb']], [/cube/, [M + 'cube-of-force', M + 'cubic-gate']],
  [/feather/, ['feather-token-bird', 'feather-token-fan', 'feather-token-tree', 'feather-token-whip'].map((i) => M + i)],
  [/deck|cards?\b/, [M + 'deck-of-illusions', M + 'mysterious-deck', E + 'gaming-set-playing-cards']],
  [/\bbag|pouch|sack|satchel/, [M + 'bag-of-holding', E + 'pouch', E + 'sack', M + 'bag-of-tricks']], [/backpack|knapsack/, [E + 'backpack']], [/chest|case|box/, [E + 'chest']], [/rope/, [E + 'rope']], [/tent/, [E + 'tent']], [/lock/, [E + 'lock']], [/manacle|shackle/, [E + 'manacles']],
  [/thieves/, [E + 'thieves-tools']], [/disguise/, [E + 'disguise-kit']], [/healer|medic/, [E + 'healers-kit']], [/alchemist/, [E + 'alchemists-supplies']], [/tool|kit\b/, [E + 'tinkers-tools', E + 'smiths-tools']],
  [/scope|magnifying/, [E + 'spyglass', E + 'magnifying-glass']], [/banner|standard|flag/, [E + 'costume']], [/symbol|thurible|censer/, [E + 'holy-symbol-emblem', E + 'holy-symbol-reliquary', E + 'holy-symbol-amulet']],
  [/cauldron|pot\b/, [E + 'pot-iron']], [/wine|ale|coffee/, [E + 'wine-bottle-common', E + 'ale-mug']], [/soup|fruit|apple|food|bread|meal/, [E + 'rations', E + 'bread-loaf', E + 'cheese-wedge']],
  [/ingot|chunk|\brod\b|baton|scepter/, [M + 'immovable-rod', M + 'rod-of-absorption', M + 'rod-of-rulership']], [/clothing|suit|dress|scarf/, [E + 'clothes-fine', E + 'clothes-travelers']],
  [/rune|stone|gem|pearl|ruby|emerald|topaz|garnet|quartz|diamond/, [M + 'elemental-gem', M + 'stone-of-good-luck-luckstone', M + 'pearl-of-power', M + 'gem-of-brightness', M + 'sending-stones']],
  [/wings/, [M + 'wings-of-flying']], [/staff/, [M + 'staff-of-power', M + 'staff-of-the-magi', M + 'staff-of-the-woodlands']], [/cart|wagon/, [E + 'wagon']], [/fulu|tattoo|contract/, [E + 'parchment', E + 'paper', E + 'ink']],
];
const TYPE_ICONS = {
  weapon: [M + 'weapon-1'], armor: [M + 'armor-1'], shield: [E + 'shield'], backpack: [E + 'backpack'], kit: [E + 'explorers-pack'],
  ammo: [E + 'arrows', E + 'bolts', E + 'bullets-firearm', M + 'ammunition-1', M + 'ammunition-of-slaying'],
  treasure: [M + 'elemental-gem', M + 'gem-of-seeing', E + 'pouch'],
  consumable: ['elixir-of-health', 'potion-of-resistance', 'bead-of-force', 'bead-of-nourishment', 'universal-solvent', 'iron-flask', 'philter-of-love'].map((i) => M + i),
  equipment: ['marvelous-pigments', 'figurine-of-wondrous-power-serpentine-owl', 'talisman-of-the-sphere', 'decanter-of-endless-water', 'handy-haversack', 'stone-of-good-luck-luckstone', 'immovable-rod', 'instant-fortress'].map((i) => M + i),
};

const slugOf = (name, apostrophe) => String(name || '').toLowerCase().replace(/\s*\([^)]*\)/g, '').replace(/['’]/g, apostrophe).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The same name always picks the same icon of a list. */
function pick(list, name) {
  let hash = 7;
  for (const ch of String(name)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return list[hash % list.length];
}

function spellIcon(name, data) {
  const slug = slugOf(name, '-');
  if (SPELL_ICON_NAMES.has(slug)) return slug;
  if (SPELL_ICON_NAMES.has(SPELL_ALIASES[slug])) return SPELL_ALIASES[slug];
  const traits = new Set([
    ...(Array.isArray(data.traits) ? data.traits : (data.traits?.value ?? [])),
    ...Object.values(data.damage && typeof data.damage === 'object' ? data.damage : {}).map((d) => d?.type),
  ]);
  const list = SPELL_THEMES.find(([trait]) => traits.has(trait))?.[1]
    ?? SPELL_WORDS.find(([re]) => re.test(String(name).toLowerCase()))?.[1]
    ?? SPELL_DEFAULT;
  return pick(list.filter((i) => SPELL_ICON_NAMES.has(i)), name);
}

function equipmentIcon(name, type, data) {
  const slug = slugOf(name, '');
  if (EQUIPMENT_ICON_NAMES.has(slug)) return E + slug;
  if (MAGIC_ICON_NAMES.has(slug)) return M + slug;
  const lower = String(name || '').toLowerCase();
  if (type === 'weapon' && data.baseItem === 'staff') return pick(ITEM_WORDS.find(([re]) => re.test('staff'))[1], name);
  if (['weapon', 'armor', 'shield'].includes(type)) {
    const base = String(data.baseItem || '');
    const found = BASE_ICONS[base] || (EQUIPMENT_ICON_NAMES.has(base) ? base : GROUP_ICONS[data.group]);
    if (found) return (E + found).replace('equipment/../', '');
    return pick(TYPE_ICONS[type], name);
  }
  if (type === 'ammo') {
    const kind = /arrow/.test(lower) ? 'arrows' : /bolt/.test(lower) ? 'bolts' : /bullet|round|shot|magazine|pellet/.test(lower) ? 'bullets-firearm' : '';
    return kind ? E + kind : pick(TYPE_ICONS.ammo, name);
  }
  const text = `${lower} ${String(data.category || '').toLowerCase()} ${String(data.usage?.value || '').replace(/^worn/, '')}`;
  return pick(ITEM_WORDS.find(([re]) => re.test(text))?.[1] ?? TYPE_ICONS[type] ?? TYPE_ICONS.equipment, name);
}

const GENERIC = /\/icons\/svg\/(items|schools)\//;

/** Icon URL for an item: its own one, or a painted icon in place of a missing or generic one. */
export function resolveItemIcon(item) {
  const own = item?.imgUrl || item?.img || '';
  if (own && !GENERIC.test(own)) return own;
  const type = getItemType(item);
  const data = item?.system ?? item?.data ?? {};
  if (type === 'spell') return `${ROOT}spells/${spellIcon(item.name, data)}.webp`;
  if (['action', 'feat', 'effect', 'melee'].includes(type)) return `${ROOT}${type === 'melee' ? equipmentIcon(item.name, 'weapon', data) : `spells/${spellIcon(item.name, data)}`}.webp`;
  if (TYPE_ICONS[type]) return `${ROOT}${equipmentIcon(item.name, type, data)}.webp`;
  return own;
}

/** Icons of the actions every character has, by the id the sheet gives them. */
export const standardActionIcon = (id) => `${ROOT}${STANDARD_ICONS[id] || 'spells/magic-circle'}.webp`;
const STANDARD_ICONS = {
  investigate: E + 'magnifying-glass', search: E + 'spyglass', scout: 'spells/arcane-eye', 'avoid-notice': 'spells/pass-without-trace',
  defend: E + 'shield', 'repeat-spell': 'spells/magic-circle', hustle: 'spells/haste',
  craft: E + 'smiths-tools', 'earn-income': E + 'pouch', 'treat-disease': E + 'healers-kit', retrain: E + 'book', subsist: E + 'rations',
};

// Files in assets/icons; tests/item-icons.test.mjs fails when a list and its folder differ.
const SPELL_ICON_NAMES = new Set('acid-arrow acid-splash aid alarm alter-self animal-friendship animal-messenger animal-shapes animate-dead animate-objects antilife-shell antimagic-field antipathy-sympathy arcane-eye arcane-hand arcane-lock arcane-sword arcanist-s-magic-aura astral-projection augury aura-of-life awaken bane banishment barkskin beacon-of-hope befuddlement bestow-curse black-tentacles blade-barrier bless blight blindness-deafness blink blur burning-hands call-lightning calm-emotions chain-lightning charm-monster charm-person chill-touch chromatic-orb circle-of-death clairvoyance clone cloudkill color-spray command commune-with-nature commune comprehend-languages compulsion cone-of-cold confusion conjure-animals conjure-celestial conjure-elemental conjure-fey conjure-minor-elementals conjure-woodland-beings contact-other-plane contagion contingency continual-flame control-water control-weather counterspell create-food-and-water create-or-destroy-water create-undead creation cure-wounds dancing-lights darkness darkvision daylight death-ward delayed-blast-fireball demiplane detect-evil-and-good detect-magic detect-poison-and-disease detect-thoughts dimension-door disguise-self disintegrate dispel-evil-and-good dispel-magic dissonant-whispers divination divine-favor divine-smite divine-word dominate-beast dominate-monster dominate-person dragon-s-breath dream druidcraft earthquake eldritch-blast elementalism enhance-ability enlarge-reduce ensnaring-strike entangle enthrall etherealness expeditious-retreat eyebite fabricate faerie-fire faithful-hound false-life fear feather-fall find-familiar find-steed find-the-path find-traps finger-of-death fire-bolt fire-shield fire-storm fireball flame-blade flame-strike flaming-sphere flesh-to-stone floating-disk fly fog-cloud forbiddance forcecage foresight freedom-of-movement freezing-sphere gaseous-form gate geas gentle-repose giant-insect glibness globe-of-invulnerability glyph-of-warding goodberry grease greater-invisibility greater-restoration guardian-of-faith guards-and-wards guidance guiding-bolt gust-of-wind hallow hallucinatory-terrain harm haste heal healing-word heat-metal hellish-rebuke heroes-feast heroism hex hideous-laughter hold-monster hold-person holy-aura hunter-s-mark hypnotic-pattern ice-knife ice-storm identify illusory-script imprisonment incendiary-cloud inflict-wounds insect-plague instant-summons invisibility irresistible-dance jump knock legend-lore lesser-restoration levitate light lightning-bolt locate-animals-or-plants locate-creature locate-object longstrider mage-armor mage-hand magic-circle magic-jar magic-missile magic-mouth magic-weapon magnificent-mansion major-image mass-cure-wounds mass-heal mass-healing-word mass-suggestion maze meld-into-stone mending message meteor-swarm mind-blank mind-spike minor-illusion mirage-arcane mirror-image mislead misty-step modify-memory moonbeam move-earth nondetection pass-without-trace passwall phantasmal-force phantasmal-killer phantom-steed planar-ally planar-binding plane-shift plant-growth poison-spray polymorph power-word-heal power-word-kill power-word-stun prayer-of-healing prestidigitation prismatic-spray prismatic-wall private-sanctum produce-flame programmed-illusion project-image protection-from-energy protection-from-evil-and-good protection-from-poison purify-food-and-drink raise-dead ray-of-enfeeblement ray-of-frost ray-of-sickness regenerate reincarnate remove-curse resilient-sphere resistance resurrection reverse-gravity revivify rope-trick sacred-flame sanctuary scorching-ray scrying searing-smite secret-chest see-invisibility seeming sending sequester shapechange shatter shield-of-faith shield shillelagh shining-smite shocking-grasp silence silent-image simulacrum sleep sleet-storm slow sorcerous-burst spare-the-dying speak-with-animals speak-with-dead speak-with-plants spider-climb spike-growth spirit-guardians spiritual-weapon starry-wisp stinking-cloud stone-shape stoneskin storm-of-vengeance suggestion summon-dragon sunbeam sunburst symbol telekinesis telepathic-bond teleport teleportation-circle thaumaturgy thunderwave time-stop tiny-hut tongues transport-via-plants tree-stride true-polymorph true-resurrection true-seeing true-strike tsunami unseen-servant vampiric-touch vicious-mockery vitriolic-sphere wall-of-fire wall-of-force wall-of-ice wall-of-stone wall-of-thorns warding-bond water-breathing water-walk web weird wind-walk wind-wall wish word-of-recall zone-of-truth'.split(' '));
const EQUIPMENT_ICON_NAMES = new Set('acid alchemists-fire alchemists-supplies ale-mug antitoxin arcane-focus-crystal arcane-focus-orb arcane-focus-rod arcane-focus-staff arcane-focus-wand arrows backpack ball-bearings barrel basket battleaxe bedroll bell blanket block-and-tackle blowgun bolts book bottle-glass bread-loaf breastplate brewers-supplies bucket bullets-firearm bullets-sling-20 burglars-pack calligraphers-supplies caltrops candle carpenters-tools carriage cart cartographers-tools case-crossbow-bolt case-map-or-scroll chain-mail chain-shirt chain chariot cheese-wedge chest climbers-kit clothes-fine clothes-travelers club cobblers-tools component-pouch cooks-utensils costume crowbar dagger dart diplomats-pack disguise-kit druidic-focus-sprig-of-mistletoe druidic-focus-wooden-staff druidic-focus-yew-wand dungeoneers-pack entertainers-pack explorers-pack feed-per-day flail flask forgery-kit gaming-set-dice gaming-set-dragonchess gaming-set-playing-cards gaming-set-three-dragon-ante glaive glassblowers-tools grappling-hook greataxe greatclub greatsword halberd half-plate-armor hand-crossbow handaxe healers-kit heavy-crossbow herbalism-kit hide-armor holy-symbol-amulet holy-symbol-emblem holy-symbol-reliquary holy-water hunting-trap ink-pen ink javelin jewelers-tools jug ladder lamp lance lantern-bullseye lantern-hooded leather-armor leatherworkers-tools light-crossbow light-hammer lock longbow longsword mace magnifying-glass manacles map masons-tools maul mirror morningstar musical-instrument-bagpipes musical-instrument-drum musical-instrument-dulcimer musical-instrument-flute musical-instrument-horn musical-instrument-lute musical-instrument-lyre musical-instrument-pan-flute musical-instrument-shawm musical-instrument-viol musket navigators-tools needles net oil padded-armor painters-supplies paper parchment perfume pike pistol plate-armor poison-basic poisoners-kit pole pot-iron potters-tools pouch priests-pack quarterstaff quiver ram-portable rapier rations ring-mail robe rope sack saddle-exotic saddle-military saddle-riding scale-mail scholars-pack scimitar shield shortbow shortsword shovel sickle signal-whistle sled sling smiths-tools spear spikes-iron splint-armor spyglass string studded-leather-armor tent thieves-tools tinderbox tinkers-tools torch trident vial wagon war-pick warhammer waterskin weavers-tools whip wine-bottle-common wine-bottle-fine woodcarvers-tools'.split(' '));
const MAGIC_ICON_NAMES = new Set('adamantine-armor ammunition-1 ammunition-2 ammunition-3 ammunition-of-slaying amulet-of-health amulet-of-proof-against-detection-and-location amulet-of-the-planes animated-shield apparatus-of-the-crab armor-1 armor-2 armor-3 armor-of-invulnerability armor-of-resistance armor-of-vulnerability arrow-catching-shield bag-of-beans bag-of-devouring bag-of-holding bag-of-tricks bead-of-force bead-of-nourishment belt-of-dwarvenkind belt-of-giant-strength-cloud belt-of-giant-strength-fire belt-of-giant-strength-frost-or-stone belt-of-giant-strength-hill belt-of-giant-strength-storm berserker-axe boots-of-elvenkind boots-of-levitation boots-of-speed boots-of-striding-and-springing boots-of-the-winterlands bowl-of-commanding-water-elementals bracers-of-archery bracers-of-defense brazier-of-commanding-fire-elementals brooch-of-shielding broom-of-flying candle-of-invocation cape-of-the-mountebank carpet-of-flying censer-of-controlling-air-elementals chime-of-opening circlet-of-blasting cloak-of-arachnida cloak-of-displacement cloak-of-elvenkind cloak-of-invisibility cloak-of-protection cloak-of-the-bat cloak-of-the-manta-ray crystal-ball-of-mind-reading crystal-ball-of-telepathy crystal-ball-of-true-seeing crystal-ball cube-of-force cubic-gate dagger-of-venom dancing-sword decanter-of-endless-water deck-of-illusions defender demon-armor dimensional-shackles dragon-orb dragon-scale-mail dragon-slayer dust-of-disappearance dust-of-dryness dust-of-sneezing-and-choking dwarven-plate dwarven-thrower efficient-quiver efreeti-bottle elemental-gem elixir-of-health elven-chain energy-bow eversmoking-bottle eyes-of-charming eyes-of-minute-seeing eyes-of-the-eagle feather-token-anchor feather-token-bird feather-token-fan feather-token-swan-boat feather-token-tree feather-token-whip figurine-of-wondrous-power-bronze-griffon figurine-of-wondrous-power-ebony-fly figurine-of-wondrous-power-golden-lions figurine-of-wondrous-power-ivory-goats figurine-of-wondrous-power-marble-elephant figurine-of-wondrous-power-obsidian-steed figurine-of-wondrous-power-onyx-dog figurine-of-wondrous-power-serpentine-owl figurine-of-wondrous-power-silver-raven flame-tongue folding-boat frost-brand gauntlets-of-ogre-power gem-of-brightness gem-of-seeing giant-slayer glamoured-studded-leather gloves-of-missile-snaring gloves-of-swimming-and-climbing gloves-of-thievery goggles-of-night hammer-of-thunderbolts handy-haversack hat-of-disguise hat-of-many-spells headband-of-intellect helm-of-brilliance helm-of-comprehending-languages helm-of-telepathy helm-of-teleportation holy-avenger horn-of-blasting horn-of-valhalla-brass horn-of-valhalla-bronze horn-of-valhalla-iron horn-of-valhalla-silver horseshoes-of-a-zephyr horseshoes-of-speed immovable-rod instant-fortress ioun-stone-of-absorption ioun-stone-of-agility ioun-stone-of-awareness ioun-stone-of-fortitude ioun-stone-of-greater-absorption ioun-stone-of-insight ioun-stone-of-intellect ioun-stone-of-leadership ioun-stone-of-mastery ioun-stone-of-protection ioun-stone-of-regeneration ioun-stone-of-reserve ioun-stone-of-strength ioun-stone-of-sustenance iron-bands iron-flask javelin-of-lightning lantern-of-revealing luck-blade mace-of-disruption mace-of-smiting mace-of-terror mantle-of-spell-resistance manual-of-bodily-health manual-of-gainful-exercise manual-of-golems manual-of-quickness-of-action marvelous-pigments medallion-of-thoughts mirror-of-life-trapping mithral-armor mysterious-deck necklace-of-adaptation necklace-of-fireballs necklace-of-prayer-beads nine-lives-stealer oathbow oil-of-etherealness oil-of-sharpness oil-of-slipperiness pearl-of-power periapt-of-health periapt-of-proof-against-poison periapt-of-wound-closure philter-of-love pipes-of-haunting pipes-of-the-sewers plate-armor-of-etherealness portable-hole potion-of-animal-friendship potion-of-clairvoyance potion-of-climbing potion-of-diminution potion-of-flying potion-of-gaseous-form potion-of-giant-strength-cloud potion-of-giant-strength-fire potion-of-giant-strength-frost-or-stone potion-of-giant-strength-hill potion-of-giant-strength-storm potion-of-greater-healing potion-of-growth potion-of-healing potion-of-heroism potion-of-invisibility potion-of-invulnerability potion-of-longevity potion-of-mind-reading potion-of-poison potion-of-resistance potion-of-speed potion-of-superior-healing potion-of-supreme-healing potion-of-vitality potion-of-water-breathing quarterstaff-of-the-acrobat ring-of-animal-influence ring-of-djinni-summoning ring-of-elemental-command ring-of-evasion ring-of-feather-falling ring-of-free-action ring-of-invisibility ring-of-jumping ring-of-mind-shielding ring-of-protection ring-of-regeneration ring-of-resistance ring-of-shooting-stars ring-of-spell-storing ring-of-spell-turning ring-of-swimming ring-of-telekinesis ring-of-the-ram ring-of-three-wishes ring-of-warmth ring-of-water-walking ring-of-x-ray-vision robe-of-eyes robe-of-scintillating-colors robe-of-stars robe-of-the-archmagi robe-of-useful-items rod-of-absorption rod-of-alertness rod-of-lordly-might rod-of-resurrection rod-of-rulership rod-of-security rope-of-climbing rope-of-entanglement scarab-of-protection scimitar-of-speed sending-stones sentinel-shield shield-1 shield-2 shield-3 shield-of-missile-attraction shield-of-the-cavalier slippers-of-spider-climbing sovereign-glue spell-scroll-1st-level spell-scroll-2nd-level spell-scroll-3rd-level spell-scroll-4th-level spell-scroll-5th-level spell-scroll-6th-level spell-scroll-7th-level spell-scroll-8th-level spell-scroll-9th-level spell-scroll-cantrip spellguard-shield sphere-of-annihilation staff-of-charming staff-of-fire staff-of-frost staff-of-healing staff-of-power staff-of-striking staff-of-swarming-insects staff-of-the-magi staff-of-the-python staff-of-the-woodlands staff-of-thunder-and-lightning staff-of-withering stone-of-controlling-earth-elementals stone-of-good-luck-luckstone sun-blade sword-of-life-stealing sword-of-sharpness sword-of-wounding talisman-of-pure-good talisman-of-the-sphere talisman-of-ultimate-evil thunderous-greatclub tome-of-clear-thought tome-of-leadership-and-influence tome-of-understanding trident-of-fish-command universal-solvent vicious-weapon vorpal-sword wand-of-binding wand-of-enemy-detection wand-of-fear wand-of-fireballs wand-of-lightning-bolts wand-of-magic-detection wand-of-magic-missiles wand-of-paralysis wand-of-polymorph wand-of-secrets wand-of-the-war-mage-1 wand-of-the-war-mage-2 wand-of-the-war-mage-3 wand-of-web wand-of-wonder weapon-1 weapon-2 weapon-3 weapon-of-warning well-of-many-worlds wind-fan winged-boots wings-of-flying'.split(' '));
