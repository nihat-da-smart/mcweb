# mcweb

A browser port of singleplayer Minecraft: Java Edition 26.4, built from the game's own data.

Nothing from the game ships in this folder. `npm run setup` reads your own client and server jars and builds
everything under `public/` on your machine.

## Run it

Needs Node 20+ and Java 25+ (the Java runtime that the Minecraft launcher installs is found automatically).

    npm install
    npm run setup -- path/to/client-26.4.jar path/to/server-26.4.jar
    npm run dev

Then open the printed URL. If setup cannot find Java 25, point it at one:

    JAVA=/path/to/java npm run setup -- path/to/client-26.4.jar path/to/server-26.4.jar

Sounds, music and the title screen panorama are not inside the jars. Setup picks them up from the launcher's
assets folder when it finds one. To name the folder (or a zip of it) yourself, pass it as a third argument:

    npm run setup -- path/to/client-26.4.jar path/to/server-26.4.jar path/to/assets

Run setup again after updating this folder: the generated data format changes between versions. It
remembers the files it used, so after an update this is enough:

    npm run setup

(Without arguments and without a previous run it looks for `server.jar` next to this folder and in Downloads
and Desktop, and for the client jar of the same version in the launcher's `versions` folder.)

Without the launcher (a computer that has no Minecraft installed), `npm run fetch` gets the same files from
Mojang's own servers, as the launcher does: the client and server jars of 26.4 (checked against their checksums),
the launcher assets setup reads, and Java 25 (Eclipse Temurin) when none is installed, all under `.cache/`, then it
runs setup with them. `node tools/fetch-game.mjs <version>` fetches another version without running setup.

### In a GitHub Codespace

The repository has a dev container (`.devcontainer/devcontainer.json`). Create a codespace from it (Code, Codespaces,
Create codespace) and wait: the first start runs `npm ci` and `npm run fetch` (a few minutes: the game's files come
from Mojang and are built into `public/` inside the codespace, never into git). Each time the codespace opens,
`npm start` builds the game and serves it on port 4173, which opens in a new browser tab. The game itself runs in
your browser, so it plays as fast as on your own computer; the codespace only serves the files.

The forwarded port is private to your GitHub account unless you make it public in the Ports tab. Keep it private:
a public port hands the game to anyone with the link, and lets anyone use the multiplayer bridge through your
codespace. Multiplayer, skins and resource packs from servers work through the private port as they do locally.

## New in 26.4

- the ice caves, a cave biome under frozen oceans and coasts, with their own ores, ice crevasses, ice crystals, icicle
  clusters, large icicles and snow
- brittle ice that cracks under whoever stands on it until it breaks, icicles that fall when what holds them is gone, ice
  crystals, and the new building blocks: packed ice bricks and chiseled packed ice, snow bricks, calcite pillars,
  polished calcite and its bricks (with their slabs, stairs and walls) and chiseled soulshale
- the frostbite, a zombie of the cold that throws ice balls from up to sixteen blocks and freezes what it strikes; a
  zombie that spends seven seconds in powder snow shakes for fifteen more and turns into one (a husk into a zombie)
- ice balls to throw and to dispense, the freezing effect with its potions and arrows, and the cold sulfur cube (blue
  ice in it) that freezes the water under it
- jukeboxes that hold a playlist of discs, and the disc "Flurry"
- `/effect` with several effects (or a tag of them) at once
- the Other Players screen (P), the repeat recipe or trade key (R), the debug screen in groups with its options screen
  (F3 + F6), names for the recipe book's tabs, and improved fog: far terrain fades into the sky drawn behind it rather
  than into the fog's colour (Video Settings, on by default), with the sky occluder over what lies below the horizon
- multiplayer with 26.4 servers (protocol 778)

## Controls

The key bindings are the game's own, with the game's defaults, on the same physical keys on every keyboard
layout. Change them under Options > Controls > Key Binds (a click on a key, then the new key or mouse button;
Esc unbinds). They are saved in the browser together with the other options.

| Key | Action |
| --- | --- |
| W A S D | move |
| Space | jump; double tap to fly in creative, hold to rise |
| Left Shift | sneak; sink while flying |
| Left Ctrl | sprint (double tapping W sprints too) |
| Left mouse | attack, break blocks |
| Right mouse | use, place blocks; the off hand gets its turn when the main hand does nothing |
| Middle mouse | pick block (a mob gives its spawn egg, a frame what it holds); with Ctrl in creative the block's data comes along |
| 1-9, mouse wheel | hotbar slot (a spectator gets its menu; the wheel moves through it, or sets the flying speed) |
| E | inventory |
| F | swap the held item with the off hand |
| Q | drop the held item, with Ctrl the whole stack |
| T | chat |
| / | chat that starts with a slash, for commands |
| C + 1-9, X + 1-9 | save and load a hotbar (creative) |
| F1 | hide the interface |
| F2 | screenshot, saved through the browser's download |
| F5 | first person, third person from behind, third person from the front |
| F11 | fullscreen |
| Esc | game menu |
| F3 | debug screen (as in 26.4: its entries in groups of facts in two columns, what each shows set under F3 + F6) |
| F3 + A, B, G | reload chunks, show hit boxes, show chunk borders |
| F3 + H, C, I | advanced tooltips, copy your position, copy the targeted block or mob as a command |
| F3 + D, P, V | clear the chat, pause when the window loses focus (on or off), version |
| F3 + F4 | game mode switcher: F4 walks through the modes, letting go of F3 switches |
| F3 + N | spectator mode and back |
| F3 + F6 | debug options: each entry of the debug screen off, shown with F3 or always, the Default and Performance profiles, its own GUI scale |
| F3 + 2, F3 + 4 | the frame time and tick time charts, the light map |
| F3 + Esc | pause without the menu |
| R | in a crafting screen, the last recipe placed again (Shift: as many as fit); in a villager's screen, the trade chosen again (26.4) |
| P | Other Players: everyone on the server with their skins, mute and unmute (only in multiplayer: in singleplayer it says so, as the game does) |
| L, G, O, Tab | advancements, quick actions, friends, player list: these have nothing to show in singleplayer |

Options > Controls holds the game's switches: hold or toggle for sneak, sprint, attack and use, auto-jump,
the sprint window, the operator items tab. Mouse Settings holds sensitivity, scroll sensitivity, discrete
scrolling, the two inverts and the cursor shapes. Options > Music & Sound sets the master volume and the volume of
each kind of sound (music, jukeboxes and note blocks, weather, blocks, hostile and friendly mobs, players, ambience,
the interface), how often music plays, closed captions and directional audio. Closed captions name each sound you
hear in the bottom right corner, fading over three seconds, with an arrow towards a sound you are not facing; they
show over containers, books and signs, even with the interface hidden. Directional audio pans the sounds of the
world with the browser's HRTF instead of plain stereo.

Options > Chat Settings holds the chat's visibility (Shown, Commands Only, Hidden: what is hidden stays out of the
chat, and what may not be sent is said under the input), its text opacity, background opacity, text size, line
spacing, width and the two heights, the delay between player messages (the waiting ones show as pending lines that a
click lets through), the narrator, reduced debug info and Save Unsent Chats (a chat closed with Esc keeps its text,
shown faintly in italics until you type). Options > Accessibility Settings has the narrator (the browser's speech
voice reads the screens, the buttons under the pointer and the chat; Ctrl+B, Cmd+B on a Mac, steps through its modes
with a toast), the menu background blur, the distortion, FOV, darkness pulsing and damage tilt strengths, the glint
speed and strength, the high contrast block outline, hiding the sky flashes of lightning and the splash texts, the
panorama speed, the monochrome Mojang Studios loading screen, notification time, and the Accessibility Guide link.
Options > Skin Customization switches the parts of the skin's second layer (hat, jacket, sleeves, pant legs) and the
main hand: left handed, the held item, the attack and the off hand slot change sides in first person, in third
person and on the hotbar. Options > Language (also the globe on the title screen) lists the game's languages with a
search box; another one takes over the whole game (its strings over English, as the game loads them), and Font
Settings has Force Unicode Font and Japanese Glyph Variants. The languages and the unicode font come from the
launcher's assets, as the sounds do: the setup copies every language and cuts the unifont glyphs (the ones the
bitmap fonts do not have: Chinese, Japanese, Korean, Thai and the rest) into pages that load when first drawn, in
the interface and on signs alike. Right to left languages have their runs turned round (without the Arabic letter
forms the game joins). Options > Credits & Attribution shows the credits and links to the attribution and licenses.
A button whose label is too wide for it slides the label to and fro, as the game does.

Inside inventory screens the mouse and keys work as in the game: shift click moves stacks, right click splits
or places one, dragging spreads a stack, double click collects, number keys and F swap with the hotbar and
the off hand, Q throws, middle click clones in creative. In the creative inventory T jumps to the search.

Commands work in worlds with "Allow Commands" (on by default for creative worlds): `/gamemode`, `/defaultgamemode`,
`/difficulty`, `/time` (with the clocks of each dimension, `rate`, `pause` and `resume`), `/weather`, `/give`, `/clear`,
`/effect`, `/enchant`, `/xp`, `/tp`, `/kill`, `/summon`, `/setblock`, `/fill`, `/gamerule`, `/spawnpoint`,
`/setworldspawn`, `/recipe`, `/advancement`, `/locate` (`structure`, `biome`, `poi`), `/compute`, `/scoreboard`, `/trigger`, `/execute`, `/tellraw`,
`/title`, `/tag`, `/team`, `/teammsg` (`/tm`), `/ride`, `/rotate`, `/damage`, `/random`, `/playsound`, `/stopsound`,
`/particle`, `/swing`, `/version`, `/kick`, `/data`, `/clone`, `/fillbiome`, `/item`, `/loot`, `/place` (`feature`, `template`, `structure`, `jigsaw`), `/worldborder`, `/bossbar`, `/tick`, `/spreadplayers`, `/attribute`, `/spectate`, `/posteffect`, `/forceload`, `/waypoint`, `/dialog`, `/function`, `/return`, `/schedule`, `/reload`, `/datapack`, `/stopwatch`, `/debug` (`start`, `stop`, `function`), `/jfr`, `/publish`, `/unpublish`, `/fetchprofile`, `/seed`, `/say`, `/me`, `/msg` (`/tell`, `/w`), `/list` and `/help`; without
cheats the ones anyone may use.
They run as the game runs them, from its own command tree: every command, `/execute` stage and redirect parsed the way
Brigadier parses it, with the game's errors (the message, then the place in the command marked in red), the result each
command gives back (for `execute store`) and the feedback for one target or many. `/execute` has `as`, `at`,
`positioned` (a position, `as`, `over` a heightmap), `rotated`, `facing`, `align`, `anchored`, `in`, `summon`, `on`,
`if|unless items` (item predicates with their tests in brackets: a component there, equal to a value, `custom_data~`,
`damage~`, `enchantments~`, `count`, `!` and `|`), `if|unless predicate` (by id or written out: entity properties and
scores, the location, the weather, the time, number checks with scores and storages),
`if`/`unless` (`block`, `blocks`, `entity`, `score`, `biome`, `loaded`, `dimension`, `data`), `store result`/`success`
(into a score, or as a number of any kind into the data of a block, an entity or a storage) and `run`, with the fork limit of the game rule max_command_forks. Selectors have every option (`name`, `distance`, `level`,
`x`/`y`/`z`/`dx`/`dy`/`dz`, `x_rotation`, `y_rotation`, `limit`, `sort`, `gamemode`, `team`, `type` with tags,
`tag`, `nbt`, `scores`, `advancements`) and run on every kind of entity. `/data` reads and changes NBT as the game
types it (bytes, shorts, longs, floats, arrays, `bool()` and `uuid()`, the SNBT grammar's numbers and escapes): the data
of an entity as it saves it (the common fields, health and effects, equipment, and what each kind adds: variants, colours,
sizes, villager data), of a block entity (items with their components, sign text, furnaces, command blocks, spawners and
the rest) and of storage kept with the world, through NBT paths with every kind of node (keys, `[index]`, `[]`, `{...}`
matches), printed in the game's colours and in the order its hash maps give. `/clone` copies or moves a box (masked,
filtered, forced, strict) with its block entities and waiting ticks; `/fillbiome` sets the biome of each 4 x 4 x 4 cell,
any biome of any dimension, and the colours follow. `/item` replaces, fills or overrides slots named the game's way
(`container.*`, `hotbar.3`, `armor.head`, `weapon.offhand`, `saddle`, `horse.*`, `enderchest.*`...) with an item or with
what other slots hold, and changes them with item modifiers; `/loot` rolls a loot table, a fishing catch, a kill or a
mined block (with the tool or the hand's item) and gives it, inserts it, drops it or sets it into slots. `/place` puts a
configured feature, a structure template (the world's own, a data pack's or the game's; turned, mirrored, with an integrity and seed, strict), a whole
structure in the chunk of the position whatever the biome (a village, a desert pyramid, a mineshaft...) or the pieces a
jigsaw pool grows from a named jigsaw, into the live world with its block entities, entities and the neighbours' shapes
updated the way the game's update flags say. Item stacks
take every component the port keeps, in `/give` and the rest, and every entity there is can be summoned with its data: mobs, the Giant, the Mannequin, display entities, interactions, markers, cushions, vehicles, every projectile (arrows, tridents, thrown items and potions, fireballs, skulls, wind charges, rockets, shulker bullets, llama spit, eyes of ender), falling blocks, area effect clouds, evoker fangs, item frames, paintings, leash knots and ominous item spawners. The scoreboard keeps objectives, scores
(a player's under its name, a mob's under a uuid it keeps in its save) and display slots with the world; the sidebar
shows the objective set for it with its 15 highest scores, number formats and display names, and a mob that dies takes
its scores with it. Text components (`/tellraw`, `/title`, display names) have colours, styles, translations, scores,
selectors, keybinds and hover text in the chat; `/title` shows the title and subtitle with their fade times and the
action bar. Teams color their members' names (in the chat, the death message, name tags and the glowing outline) with
their prefix and suffix; mobs leave their teammates alone, the collision rule decides who pushes whom, a team may see
its invisible members, hide name tags or death messages. Mobs keep their tags and team in their save. The up and down
arrows walk through what you sent before.
While you type a command the chat does what the game's does, worked out from the game's own command tree (the setup
copies it from your server jar): the arguments in their colours and what cannot be read in red, the usage of what may
come next or the error at the cursor above the input, and the list of what fits (shown at once with the Command
Suggestions option, otherwise on Tab; Tab takes one and cycles, the arrows walk the list). It knows block states and
their properties, items and their components, selectors with `type` and `limit`, coordinates (the block you look at
first), times with their units and the game's registries. `/fill` takes `replace <filter>` (a block or a #tag),
`/clear` an item #tag, `/spawnpoint` and `/setworldspawn` a rotation, and `/time query` the day, moon, villager schedule
and early game timelines (with `repetition`).
`/summon` takes the entity's data in SNBT after the position, as in the game: `CustomName`, `CustomNameVisible`,
`NoAI`, `Silent`, `NoGravity`, `Invulnerable`, `Glowing`, `PersistenceRequired`, `Rotation`, `Motion`, `Fire`, `Health`,
`active_effects`, `equipment` and, for armour stands, `ShowArms`, `Small`, `NoBasePlate`, `Invisible`, `Marker`,
`DisabledSlots` and `Pose`. Summoned without data a mob gets its usual gear and faces south; with data it is only what
the data says

All 58 game rules of a world (the experimental minecart speed one aside) are there, with `/gamerule` (the id with or
without `minecraft:`, the game's bounds and error messages) and with Game Menu > World Options > Edit Game Rules...: the
rules by category, a switch or a number box each, a search box, the id, description and default of the rule under the
pointer, and a question before changes are thrown away. Besides the rules the port had before, the game follows block_drops
and entity_drops and mob_drops (item frames, paintings, boats and carts, leads, falling blocks, loot and experience),
the explosion drop decays of blocks and mobs, immediate_respawn, show_death_messages (the death message goes to the chat
too, as in the game), send_command_feedback, reduced_debug_info, freeze_damage, water_source_conversion and
lava_source_conversion, spread_vines, max_entity_cramming (mobs and the player squeezed into one spot take cramming
damage), max_snow_accumulation_height, players_sleeping_percentage, respawn_radius (a player without a bed comes back on
a free spot near the world spawn, a new player starts on one), ender_pearls_vanish_on_death, projectiles_can_break_blocks,
allow_entering_nether_using_portals, forgive_dead_players, global_sound_events, pvp (your own arrows, fireworks and TNT)
max_block_modifications (`/fill`), command_blocks_work, command_block_output and max_command_sequence_length. The
rules for functions, the server's movement checks, the locator bar, admin command logs and spectators generating chunks
are kept but change nothing here (universal_anger works, see below).

Create New World has the game's three tabs (Ctrl+Tab and Ctrl+1 to 3 switch them). Game: the name (the tooltip shows
the save folder), Survival, Hardcore or Creative, the difficulty and commands. World: the world type, the seed,
Generate Structures and Bonus Chest. More: the game rules the world starts with, Experiments and Data Packs. The world
types are the game's: Default, Superflat (the classic preset: bedrock, two dirt, grass, with
villages and strongholds; the horizon and the void's darkness sit at the bottom of the world, as in the game), Large
Biomes and Amplified (both checked block for block against the game's own generator) and Single Biome (plains); with
Alt held while you click the world type, Debug Mode comes after them, as in the game: every block state laid out on a
grid at y 70 over a floor of barriers, nothing changing or ticking, a spectator at 0, 80, 0 in a peaceful world at
noon with the time standing, no Nether and no End.
Customize opens the game's editors: for Superflat the layers from the top down (Remove Layer, and Presets with the
game's nine presets and the preset string to copy or type, read as the game reads it), for Single Biome every biome
by name with a search box. The Void puts you on its stone platform, Water World in the sea. The
bonus chest is the game's: a chest of the spawn bonus loot with torches around it on a free spot of the spawn chunk.
Hardcore is the game's too: Hard and no commands for good, the hardcore hearts, the Game Over screen and a spectator
after death, and the World Options and world list say so. A world takes its picture for the list the first time enough
of it has been drawn (a square from the middle of the view, 64 by 64, as the game takes it); Reset Icon on the Edit
World screen lets it go, and the next visit takes a new one.

Experiments (Create World, More) are the game's three feature packs: Minecart Improvements, Redstone Experiments and
Villager Trade Rebalance, each with its switch and description. A world made with any of them asks first ("These
settings are experimental"), is Experimental on the world list in yellow, and asks again each time it opens, with
Create Backup and Load (the backup comes down as a zip, named by the date and the world's folder, and a toast says so)
or I Know What I'm Doing!. Its flags stay for good: `/datapack` will not turn a feature pack off, will not turn on a pack
that asks for a flag the world lacks, and leaves such packs out of what it lists and suggests. A pack chosen on the Data
Packs screen that asks for experiments shows the game's warning first, with Details listing the flags each pack needs.
Villager Trade Rebalance changes the trades as the game's pack does (an armorer starts with coal and iron for
emeralds, the librarian's books follow the biome). Minecart Improvements is the game's new cart movement: a cart rides
a tenth above its rails and spends its speed rail by rail within a tick, so it keeps to the track at any speed (the game
rule `max_minecart_speed`, 8 blocks a second unless changed, up to 1000), slows less, tilts on slopes and turns smoothly
round corners. Each rail counts once a tick: a slope adds speed, an unpowered powered rail brakes, a powered one boosts
(and starts a cart at rest away from a block at its end); a cart all but stopped between two slopes rests at the bottom.
It picks up a mob it runs into, pushes players, iron golems and other carts, passes through the block under its rail and
the top block of a slope, and is put on its rails at once when placed (not where another cart already is). With Rotate
With Minecart on, a rider turns with the cart. Redstone Experiments is the game's experimental wiring: every block update
carries an orientation (which way it faces, which way is up, which side it leans to; a random one where the game picks
one), and redstone dust works out all its changes first (what loses power goes dark, then what is still fed lights up
again) and then tells only what it connects to, in the order its orientation gives, instead of everything around it.
Make Backup on the Edit World screen saves any world the same way.

### What a browser does differently

- The game captures the mouse with the browser's pointer lock, and Esc always releases it. That is the
  browser's doing; the game answers with the game menu, like the Esc key of the game. After that the browser
  only hands the mouse back on a click, so leave the game menu with "Back to Game" (Esc closes every other
  screen as usual). Chrome also refuses to lock the pointer for about a second after Esc: if "Back to Game"
  brings the menu straight back, click it once more.
- In fullscreen (F11) Chrome and Edge give every key to the game, Esc included. There Esc opens and closes
  the game menu exactly as in the game, and holding Esc for two seconds leaves fullscreen.
- Ctrl + W closes a browser tab, and Left Ctrl + W is also "sprint forward". A page cannot take that shortcut
  away from the browser, so while Ctrl is held the browser asks before it closes the tab. To sprint without
  that question: play in fullscreen (F11) in Chrome or Edge, where every key goes to the game; or double tap
  W; or bind sprint to another key. "Quit Shortcuts: OFF" in the controls makes the browser ask every time.
  (On a Mac tabs close with Cmd + W, so Left Ctrl + W is safe there.)
- Copy, cut and paste in text fields are Ctrl + C, X, V (Cmd on a Mac).
- On a Mac the option "Right Click Emulation" (Control + click as a right click) is in the controls, off by
  default as in the game.
- The dev server sends the two headers that make the page "cross-origin isolated". With them the chunks live
  in memory that the worker threads share, so building a chunk mesh copies nothing (without them every
  request copied nine chunks, which showed as small hitches while new terrain streamed in). Served any other
  way the game still runs, with the copies.
- Terrain is generated on your machine, in worker threads (one per processor core but one, eight at most). A
  chunk can be drawn once the terrain three chunks further out exists, because trees and ores of a chunk reach
  into its neighbours. The workers get their next job the moment they finish one, work starts a little ahead
  of where you are heading, and one more ring of terrain is prepared while you stand still.
- What the simulation changes is drawn with the frame after the game tick it happened in, within four chunks
  of you: a lamp blinks in step with its clock and a line of repeaters runs instead of hopping. Farther away
  changes are drawn up to ten times a second, and flowing water and lava four times a second (new terrain
  is full of both, still finding their level).

## What matches the game

Checked block for block against chunks generated by the real 26.4 server (seed 12345):

- terrain: noise, aquifers, surface materials, cave and canyon carvers, biomes (401 chunks, 39.4 million blocks:
  the only 22 that differ are water the real server's fluid ticks had already moved on after generating)
- decoration: every overworld feature, checked in 92 isolated chunks, a lattice of 36 and one chunk in each of 56
  different overworld biomes. Trees with all trunk, foliage and root placers and their decorators, ores, geodes,
  dungeons, lakes, springs, dripstone, lush caves, sculk, glow lichen, corals, kelp and seagrass, icebergs and ice
  spikes, bamboo, pale gardens, mangroves, desert wells, fossils, snow and ice, and 26.4's ice caves
- the step the game runs when a chunk becomes active: fluids start to flow, plants that lost their support
  break, bubble columns form above magma and soul sand
- result: 81.4 million blocks compared, 0 differ
- world spawn selection and `/locate` (biomes and structures land where the real server finds them)

The comparison works on isolated chunks, because the game decorates neighbouring chunks in an order that
depends on thread timing. In normal play that order differs between two runs of the real game as well.

Checked tick for tick against the real 26.4 server with scripted test worlds (288 scenes and moments, 286 identical;
the 2 that differ show a tripwire pressed for a moment by the item of a hook that broke off, and the scripted check has
no dropped items):

- redstone circuits: signal strength along wires, inverters, clocks and torch burnout, repeater delays and
  locking, comparators in both modes, observers, powered doors, gates, lamps and bulbs
- water and lava over time: spreading, drying up, infinite sources, obsidian, cobblestone and stone
- falling sand, gravel and concrete powder, bubble columns, leaf distances, plants that lose their support
- chests joining into double chests and splitting again, including copper chests

Ported from the game code and data, checked with small test worlds and by eye:

- block states (all 37,840 of 1,311 blocks), collision and outline shapes, light values and occlusion, dumped from the server classes
- block updates: the neighbour update queue, shape updates for about 60 block classes (plants, vines, fences,
  panes, doors, beds, snow, leaves and more) and scheduled ticks in the game's order
- water and lava: spreading, slopes toward holes, infinite sources, drying up, obsidian, cobblestone, stone
  and basalt, bubble columns, sponges that soak up the water around them
- falling blocks (sand, gravel, concrete powder, anvils) with the game's entity physics
- redstone: wire, torches (with burnout), repeaters, comparators, observers, levers, buttons, pressure plates,
  lamps, copper bulbs, note blocks (a hit plays the note, a use tunes it), and doors, trapdoors and fence gates opened
  by hand or by power
- random ticks: leaf decay, grass and mycelium spread, crops, cane, cactus, bamboo, kelp and vines, farmland,
  ice and snow
- survival mode: health, hunger with saturation and exhaustion, air, fall, drowning, lava and fire damage,
  death and respawn, eating
- mining: break times from block hardness, tool rules and the player's state, the crack overlay, hit
  particles and sounds, tool durability
- drops from the game's loot tables, item entities with their physics, merging and pickup (what is picked up, by you
  or a mob, flies to whoever took it over three ticks, as items, orbs and arrows do in the game)
- inventory and crafting: every click type of the container screens, all shaped, shapeless and transmute
  recipes, the 2x2 and 3x3 grids, and the recipes that build their result from what goes in: firework stars
  (shape, colours, trail, twinkle, fade) and rockets (flight and stars), dyed leather, two worn tools made into one,
  tipped arrows. Potions, dyed leather and firework stars show their own colours, potions their effects
- chests (single and double, with lid animation), barrels, ender chests and furnaces, blast furnaces and
  smokers with fuel values and cooking times from the game data; contents are saved with the world
- tool actions: tilling, path making, stripping, scraping and wax removal from the game's block transformer
  data, buckets
- bone meal on everything the game lets it grow: crops (torchflowers a stage at a time, pitcher plants), stems,
  berries, cocoa, saplings and azaleas, grass (short grass and the biome's flowers spread around it), moss and pale
  moss (a patch), nylium (roots and fungi; netherrack beside nylium takes it), mushrooms and fungi into their huge
  forms, kelp, vines, bamboo, dripleaves, sea pickles on coral, seagrass, glow lichen, hanging roots under rooted
  dirt, propagules under mangrove leaves, petals and wildflowers, bushes and dry grass; in water it plants seagrass
  (and corals in warm oceans), from the hand or a dispenser
- lily pads and frogspawn go onto the water you look at; the debug stick (operators in creative) picks a block's
  property with a click and cycles its value with a use; knowledge books teach their recipes; in adventure mode
  tools and blocks with can_break and can_place_on work on the blocks they name
- cats turn up in villages and swamp huts; one night in ten a village may be besieged by zombies; villagers throw
  gifts to a hero of the village; llamas follow a led llama in a caravan; zombies roam through villages at night (and
  foxes stroll in); dolphins race alongside your boat; foxes and rabbits climb out of powder snow
- Curse of Binding keeps armour on, Curse of Vanishing destroys its item on death, Looting makes mobs drop their gear
  more often, Bane of Arthropods slows spiders; a brown mooshroom fed a flower gives a suspicious stew, and stews
  (crafted, from chests, from farmers) carry their effects; potion tooltips list what the effects change
- potent sulfur under still water gives off a gas that makes whatever breathes it at the surface sick; over magma it is a
  geyser that rests and erupts by turns, over lava one that never stops, throwing up whatever is in its column
- iron golems stay angry at whoever hit them for half a minute and wander their village as in the game; the game rule
  universal_anger works
- foxes pick up items they find (spitting out what they held for food), sleep in shade by day, dive head first into
  snow and turn on whoever attacks the player who trusts them; the Killer Bunny attacks; skeletons and spiders (in the
  dark) go for iron golems, trader llamas for zombies and illagers, cats, ocelots, foxes and wolves for baby turtles;
  on Peaceful no mob goes for the player
- the evoker's fangs bite (they never did damage before), and spare the evoker's allies; Johnny the vindicator goes for
  anything but other illagers; mobs see an invisible player (and one wearing a head of their kind) from less far;
  shulkers on a team defend against monsters; the tempt_range, name_tag_distance and below_name_distance attributes
  work, and a mob's score on the below_name objective shows under its name; `/item replace ... with air` empties a slot
- dispensers put armour and gear on armour stands and on mobs that pick up loot, saddles on pigs, striders, tame horses
  and nautiluses, horse armour and carpets on tame horses and llamas, chests on tame donkeys, mules and llamas; they set
  down armour stands and shulker boxes (with what they hold), wax copper with honeycomb, brush armadillos and bottle the
  honey of a full hive
- flint and steel or a fire charge lights a creeper; a creeper's Fuse and ExplosionRadius work, and one with effects
  leaves a lingering cloud of them; the weaving, oozing, wind charged and infested effects do what they do (cobwebs,
  slimes and a gust where a mob dies or a player died, silverfish when hurt)
- `/data get entity` shows (and `/summon` and `/data merge` take) the data every mob keeps in the game
- every loot function, loot condition and number provider of the game works in data packs, `/loot` and `/item modify`
  (lore, custom data, custom model data, attributes, banner patterns, books, fireworks, container contents and loot
  tables, player heads, copied names, tooltips; weather, time, scores, value and environment attribute checks; sums,
  products, conditionals, dispatchers, weighted lists and the rest)
- `/data get block` and `/data merge block` work on vaults and trial spawners (their configs and the state of their
  trial), comparators, enchanting tables, heads, bells, ender chests and end portals; an enchanting table named in an
  anvil shows its name on its screen and keeps it when broken; a player head keeps its profile and note block sound
  when placed, picked and broken, and a note block under it plays that sound
- containers and beacons with a lock (`/data merge block ... {lock:{items:"minecraft:diamond"}}` or the item's lock
  component) open only with a matching item in hand; otherwise "... is locked!" and the locked chest's sound. A
  shulker box keeps its lock when broken
- the End's sky flashes: every half minute or so a purple light swells and fades somewhere in the sky, brightening the
  island, and a rumble comes from its direction (Hide Lightning Flashes turns the brightening off; `npm run setup`
  once more adds the flash's picture)
- `/execute in <dimension> run tp @s ...` takes you to another dimension
- riding a minecart, a boat, a horse or anything else into a nether or end portal takes you through at once with your
  ride; minecarts and boats on their own go through too, boats with the mobs in them; so do arrows, snowballs and the
  like, fireballs, rockets, shulker bullets, llama spit, primed TNT (which then leaves portal blocks whole when it goes
  off), falling blocks and experience orbs. A falling block that goes through an end portal also settles where it was,
  so the block (or its item) stays behind as well: the gravity block duplication. An ender pearl thrown through a portal
  takes you to the other side, where it lands
- mobs and dropped items go through portals: a nether portal sends them to the other side at once (they come out of
  the matching portal, which is built if there is none, when you are there to see it), an end portal into the End onto
  its platform or out of it to the world spawn, a gateway to its exit. Riders go along, leads come off, and they cool
  down for fifteen seconds before they can go back (not the ender dragon, the wither or a creaking bound to its heart)
- beds follow their dimension's rules: a straw bed sets no spawn point and falls apart when you get up (in the Nether
  and the End it falls apart at once instead of blowing up); a bed or respawn anchor that blows up is "Intentional Game
  Design" and its drops thin out like any block explosion's; using an occupied bed wakes the villager in it
- endermen no longer teleport into fire, cacti, berry bushes, wither roses, powder snow or onto magma or bedrock;
  chorus fruit leaves a trail of portal particles; foxes eating it make one sound; a shulker gets off what it rides
- snow golems melt in deserts, badlands, savannas and the Nether again; villagers keep to the villager schedule
  timeline (data packs can change it); a sign item can carry its text and wax (`sign_text_front`, `sign_text_back`,
  `waxed`), which Ctrl pick block keeps; the recipe book shows the dyed armour of the dye recipes again; an item with an
  `item_model` component is drawn with that model
- the default_block_use, any_block_use, used_ender_eye and voluntary_exile advancement triggers fire (for data packs);
  the block_explosion_drop_decay and mob_explosion_drop_decay game rules work; dolphins and axolotls splash and attack
  with their own sounds
- saplings growing into trees by themselves or with bone meal, using the same tree features as world
  generation (2x2 trees, bee nests near flowers, mangrove propagules, azaleas)
- animals: pigs, cows, sheep and chickens. They start out with new chunks the way the game places them
  (same groups, same spots for a given seed), come in the cold, temperate and warm variants of their biome,
  wander, look at you, flee when hurt, follow food, breed, grow up, graze, lay eggs. Path finding, movement
  and the goal system are ports of the game's own. You can fight them (attack cooldown, knockback, critical
  hits, drops from the loot tables), shear sheep and milk cows. Saddle a pig and ride it, steering it with a
  carrot on a stick (use it for a burst of speed; it wears down into a fishing rod); lightning turns a pig into
  a zombified piglin. Nether portals in the overworld now and then let a zombified piglin out onto their frame
- monsters: zombies (baby ones too), skeletons, creepers and spiders. They appear in the dark with the game's
  spawn rules and limits (70 around you), vanish when you get too far away, hunt you by sight, climb
  (spiders), leap, burn in daylight (zombies and skeletons) and blow up (creepers, with craters, block drops
  and damage that falls off with distance and cover). Skeletons draw and shoot their bow, circle you while
  they do, stay out of the sun and run for shade when they burn. One zombie in a hundred carries an iron
  shovel, sword or spear and hits harder with it. Mobs that hurt each other fight it out
- more monsters, each with the game's own AI, spawn rules and look: husks (hunger on a hit), drowned (swim
  after you, go ashore at night, a zombie under water for long enough turns into one), zombie villagers in
  the dress of their biome and trade, strays (slowness arrows), bogged (poison arrows, shearable), parched
  (weakness arrows), cave spiders (poison bites), endermen (a stare makes them scream and come for you, they
  teleport, carry blocks off, hate water and rain and dodge arrows), slimes (three sizes that hop, split and
  only spawn in slime chunks or swamps at night), bats roosting upside down in caves, silverfish hiding in
  stone and calling their friends, endermites (from ender pearls now and then; endermen hunt them, and they
  wriggle away after two minutes), phantoms after three sleepless nights, and witches (they throw splash
  potions of slowness, poison, weakness and harming, drink water breathing, fire resistance, healing and
  swiftness, and shrug off most magic)
- water life: squid and glow squid (they push themselves along with their tentacles, flee and squirt ink when hurt;
  glow squid shine and sparkle in deep dark water and go dull for a while when hit), cod, salmon in three sizes,
  tropical fish in their 22 common looks and thousands of rare ones, and pufferfish that blow themselves up when
  something comes near and sting. Fish swim in schools that follow a leader, flee from you, flop about and
  suffocate on land, and spawn in the waters the game puts them in. A water bucket scoops a fish up and pours it
  out again with its size and colours (dispensers pour them too). Swimming mobs path find through water as in the
  game
- rabbits in the colours of their biome (white in the snow, gold in the desert) that get about in hops, flee from
  you, wolves and monsters, breed on carrots and dandelions and nibble ripe carrot farms down
- wolves in packs, in the nine colours their biomes give them and seven voices: they hunt sheep, rabbits, foxes and
  skeletons (skeletons keep away from them), turn angry with red eyes on whoever hurts one of the pack, beg with a
  tilted head when you hold their food, and shake themselves dry. A bone tames one now and then: tame wolves wear a
  collar you can dye, sit and stand when you use them, follow you (and teleport when left behind), fight whatever
  hurts you or whatever you hit, heal on meat and breed with each other
- foxes, red in the woods and white in the snow: they sleep through the day under cover, stalk chickens and rabbits
  (snow foxes fish first), crouch, wiggle and pounce, pick sweet berries off the bush, carry things in their mouth
  (and drop them when they die), sit down to look around, screech at night and keep away from you, wolves and
  polar bears; cubs bred by you trust you
- polar bears on the ice and snow: they rear up with a roar before they swipe, guard their cubs (a hurt cub sends
  the grown bears after you), hunt foxes and stay angry for a while
- mooshrooms on the mushroom fields: a bowl fills with mushroom stew, a bucket with milk, shears take five
  mushrooms and leave a plain cow, lightning turns a red one brown and back; calves take after their parents
- horses, donkeys and mules on the plains and savannas, each with its own health, speed and jump strength (herds
  share a coat colour, every horse has its own markings): tame one by riding it until it stops throwing you off
  (food calms it first), saddle it and steer it with your keys, hold the jump key to charge the jump bar and let go
  to leap; its hearts take the place of the food bar. They graze, rear up, swish their tails and gallop with the
  right hoof sounds; they wear horse armour, donkeys and mules carry a chest, sneak and use (or the inventory key
  while riding) opens their inventory, shears take the armour and saddle off. A horse and a donkey have a mule,
  foals take after their parents. Riding into deep water gets you off
- zombie horses come out on the plains and savannas at night, each with a zombie on its back holding an iron spear:
  the zombie steers the horse and charges you with the spear held out (the horse carries the charge faster), backs
  off and charges again. A zombie horse burns in the sun unless it wears horse armour, eats red mushrooms and can be
  tamed and saddled by riding it like a horse; it does not breed. In a thunderstorm a bolt now and then (more often
  where the world is harder) leaves a skeleton horse that turns into four skeleton horsemen with lightning when you
  come within ten blocks: tame horses, each carrying a skeleton with an iron helmet and enchanted gear. Skeleton
  horses walk under water instead of swimming. An untouched trap goes after fifteen minutes
- camels in the desert and in desert villages: they stroll about, sit down for a while now and then (and get up
  when a rider wants to go), follow you while you hold cactus, which heals them, makes two of them breed and their
  young grow, and the young keep near the grown ones. Saddled, a camel carries you (sneak and use opens its
  inventory), the sprint key makes it go faster, and the jump key charges a dash forwards; the jump bar shows the
  dash cooling down. A husk in the desert at night may come riding a camel husk with an iron spear and a parched
  behind it: the camel husk charges four times as fast, eats rabbit feet and can be ridden once its riders are gone
- dolphins in the oceans, in pods: they swim about, leap out of the water, come up for air (four minutes of it) and
  dry out on land, where they flop about. They grab items they find in the water, toss them and swim after them,
  swim along with you while you swim and give you dolphin's grace, and once fed raw fish they sparkle and lead the
  way to the nearest shipwreck or ocean ruin. Hurt one and the pod fights back; they keep away from guardians
- nautiluses in the oceans, under the surface: they swim about and dry out on land. A pufferfish (or a bucket of
  one) may tame one, one try in three; fish heal a tame one, which breeds a tame young one. Saddle it and ride it
  through the water where you look: its breath keeps your air from running out, and the jump key charges a dash.
  It wears nautilus armour (copper, iron, gold, diamond, netherite), sneaking opens its saddle and armour slots, and
  shears take them off. Hit one and it charges you; now and then one charges a pufferfish. Zombie nautiluses (with
  corals in warm oceans) carry drowned with tridents, burn in the sun unless armoured, and can be tamed and ridden
  too
- goats on the snowy slopes and peaks: now and then one leaps up to five blocks out and up onto a ledge it cannot
  walk to, and every so often one lines up on something it sees (you, another mob, never a goat), lowers its head
  and charges. What it hits is thrown far; a goat that charges into stone, packed ice, logs or some ores loses a
  horn instead, which drops as a goat horn. Wheat makes them follow you and breed, a bucket milks them, they take ten
  blocks less fall damage, and one in fifty is a screaming goat that is louder and charges far more often
- armadillos in the savannas and badlands: the undead nearby, whatever hurt one, or a player who sprints or rides
  close makes it roll up into a ball, where blows hurt it far less; it peeks out now and then and unrolls once the
  danger has been gone for a few seconds. It sheds a scute every five to ten minutes, a brush takes one off (and
  wears down), and spider eyes tempt them and make them breed. Fire and the like make it flee instead
- frogs in swamps and mangrove swamps, coloured by their climate (orange, white or green): they walk, swim, leap from
  lily pad to lily pad, croak, and catch small slimes and magma cubes with their tongue; a magma cube becomes a
  froglight of the frog's colour. Slimeballs tempt them and make two breed, and then one of them lays frogspawn on
  the water by the shore. It hatches into tadpoles after three to ten minutes. Tadpoles swim about, grow into frogs
  of the climate they grow up in (sooner for every slimeball), and can be scooped up in a bucket and let out again
- pandas in jungles and bamboo jungles, each with two genes that decide how it looks and acts: lazy ones amble and
  lie on their backs, worried ones keep away from you and from monsters and cower in thunderstorms, playful ones
  roll about, weak ones have half the health, aggressive ones bite back (and come along when another panda is hurt),
  brown ones are brown. Pandas pick up bamboo and cake, sit down and eat it; fed bamboo they sit and eat, fall in love,
  or (the young) grow. Two only breed with bamboo growing close by, else they grumble, and the young take a gene from
  each parent. The young roll about too and sneeze now and then (sometimes a slimeball), startling the grown ones.
  Leads do not hold them
- axolotls in the water of lush caves, in pink, brown, gold and cyan (a blue one is born one time in 1200): they
  hunt fish, squid and tadpoles in the water (then rest from hunting for two minutes), always go for drowned and
  guardians, and give a player who finishes off what they fought regeneration (and take away mining fatigue).
  Badly hurt in the water one may play dead for ten seconds, healing. On land they dry out after five minutes (rain
  or a splash of water helps). Buckets of tropical fish tempt them and make two breed (the bucket comes back with
  water), a water bucket scoops one up with its colour and age, and drowned hunt them
- splash water potions put out burning mobs and players nearby and hurt the mobs water hurts
- golden dandelions: used on a young animal (or a tadpole) it stays young until another one lets it grow again
- wolf armour: made from scutes, it goes on a grown tame wolf and takes every blow for it (magic, drowning and the
  like still get through), cracking as it wears down until it breaks. A scute mends it while the wolf sits, shears
  take it off, and dye shows on it. Dyed leather horse armour shows its colour too
- pigs, cows and chickens have voices of their own (classic, mini and big pigs, moody cows, picky chickens), and their
  young sound younger; pigs, foxes, cats, goats and armadillos make a sound when they eat what you feed them
- goat horns: from goats and pillager outposts, eight of them in the creative inventory. Using one raises it to
  your mouth and plays its call, heard 256 blocks away; then it rests for seven seconds. Music discs name their song
- mobs ride mobs: one spider in a hundred comes with a skeleton on its back, a young zombie may ride a chicken
  (chicken jockeys go when you are far away), and the rider steers: its walk, its strafing and its charge move
  the mount. Riders reach from around their mount, are saved with it and stay on it after loading. Zombies,
  husks, zombie villagers and zombified piglins with a spear charge with it, back off and charge again
- llamas in the hills and savannas, in herds of one coat: tamed by riding like horses (they cannot be steered),
  they carry a chest of one to five columns by their strength, wear a carpet, spit at wild wolves and at whoever
  hurts them (once), and wolves keep away from them. Strength and coat pass on to the young
- cats and ocelots: they creep up crouched when you tempt them with fish and sprint after prey, leap and pounce
  (strays hunt rabbits, ocelots chickens), and keep away from you until you win them over. A cat takes fish to be
  tamed (one try in three), wears a collar you can dye, sits when told, follows you, sits on chests (which then will
  not open), lit furnaces and beds, lies on beds, curls up by you when you sleep and often leaves a gift in the
  morning. Eleven coats, a classic or a royal voice, kittens with their own sounds; an ocelot comes to trust you
  after taking fish. Ocelots live in jungles; creepers keep away from both and phantoms turn back from cats
- parrots in the jungles, five colours, spawned on top of the trees: they fly with the game's flying path finding,
  perch on leaves and logs, follow other mobs about, flap with a beat that slows their fall and take no fall
  damage. Seeds tame one (one try in ten), a cookie kills it; a tame parrot sits when told, follows you and lands
  on a free shoulder, where it stays (and calls out now and then) until you fall, swim, fly, sleep or get hurt.
  They imitate the hostile mobs close by and dance when a jukebox near them starts playing
- status effects: the game's 30-odd effects with their own rules (poison, wither, regeneration, absorption,
  resistance, speed, slowness, jump boost, levitation, slow falling, haste, mining fatigue, strength,
  weakness, water breathing, fire resistance, health boost and the rest), the `/effect` command, effect icons
  at the top right that blink as they run out, poisoned, withered and absorption hearts, the swirls around
  whoever has them, milk clears them, undead mobs ignore poison and regeneration
- combat as in the game: the attack cooldown (a swing right after another does a fifth of the damage), the
  attack indicator under the crosshair or next to the hotbar, critical hits while falling, the extra
  knockback of a sprinting hit, sweep attacks with swords, weapons that wear out, knockback for you and for
  mobs with the game's formula, half a second of protection after a hit, the camera tilting away from where
  the blow came from
- armour: the armour bar, the game's protection formula with toughness, every piece wearing out with the
  damage you take, putting a piece on by using it, the equip sounds, armour on the player model in third
  person (leather in its dye colour)
- shields: hold use to block (after a quarter of a second, in front of you only), blocked blows cost the
  shield durability and push nobody back, arrows bounce off, an axe knocks the shield down for five seconds
- bows and arrows: draw time, power and spread as in the game, the critical arrows of a full draw, flight
  with drag and gravity, arrows that stick in blocks and can be picked up, fall when the block goes, slow
  down in water and vanish after a minute, burning arrows that set mobs alight
- TNT: lit by flint and steel, fire charges, redstone, burning arrows and other explosions (chain reactions
  with the short random fuse), the primed block that hops, flashes and swells, explosions that throw
  mobs, items, arrows, other TNT, falling blocks and you. Game rules `tntExplodes` and
  `tntExplosionDropDecay`
- spawn eggs for the mobs that exist (on a block, into water, on a mob of the same kind for a baby)
- item tooltips list what an item does when held or worn (attack damage and speed, armour, toughness)
- beds: sleeping through the night, the respawn point, the messages when you cannot sleep
- experience: the orbs that ores, kills, breeding, smelting and death leave behind (they merge, drift
  toward you, bounce, float up in water and are picked up one at a time), levels with the game's curve
- enchanting: every enchantment as data from the game (sharpness, protection, efficiency, fortune, silk
  touch, looting, unbreaking, mending, fire aspect, knockback, power, infinity, feather falling, respiration
  and the rest), the enchanting table with bookshelves and the game's random offers, enchanted loot and
  books, the `/enchant` command, the glint on enchanted items in the inventory
- anvils (repair with material or a second item, merging enchantments from books, renaming, the rising cost
  of each use, "Too Expensive!", anvils that wear out and break) and grindstones (enchantments off, curses
  stay, some experience back); falling anvils hurt what they land on
- the structures built from jigsaw pieces, as the game builds them: villages (all five kinds), pillager
  outposts, ancient cities, trail ruins and trial chambers (with their pool aliases: the spawners' mobs chosen for each
  chamber), with the terrain shaped around them (beardifier), template processors, and chests filled from their loot
  tables when first opened; checked piece for piece and block for block against the real server. The generator takes
  its templates from the same place the game does: a template the world saved (with a structure block) or a data pack's
  in place of the game's own of the same name
- the structures built by code and from templates, as the game builds them: mineshafts (with rails, cobwebs,
  chest minecarts and cave spider spawners, the badlands kind of dark oak), desert pyramids (with the TNT trap
  and suspicious sand), jungle temples (tripwire and dispenser traps, the lever puzzle), swamp huts (a witch and
  a black cat), igloos (some with a basement), buried treasure, shipwrecks, ocean ruins (warm and cold, in
  clusters), ruined portals (every kind of setup) and strongholds (on the game's rings, with libraries, prisons
  and the portal room of end portal frames); checked piece for piece and block for block against the real server
- monster spawners: the mob spinning inside, rounds of up to four mobs in the dark while a player is within 16
  blocks, up to six around it; dungeons have their zombie, skeleton or spider spawner and loot chests. Game rule
  `spawner_blocks_work`
- villagers: their look from the biome, professions taken from the workstation they claim, beds, bells and
  the day's schedule (work, meeting, play, rest), sleeping in their beds, doors opened and closed behind them,
  panic near monsters; trading with the trade sets of the game (demand, restocks twice a day, levels from
  Novice to Master, reputation and gossip lowering or raising prices), the merchant screen, wares shown in
  their arms; farmers harvest, replant, bake bread and fill composters; villagers share food and have
  children when a bed is free; zombies turn the villagers they kill into zombie villagers, which a golden
  apple cures; lightning makes witches
- iron golems (built from iron blocks and a carved pumpkin, or called by the villagers), guarding villages,
  mended with iron ingots; wandering traders with their trader llamas on leads; composters
- snow golems: built from snow blocks and a carved pumpkin, they throw snowballs at monsters, leave snow
  behind them, melt in warm biomes and rain, and lose their pumpkin to shears
- copper golems: a carved pumpkin on a block of copper (any stage, waxed or not) builds one, and the copper becomes a
  copper chest of its stage. A golem carries items sixteen at a time out of copper chests into chests and trapped
  chests within 32 blocks that are empty or already hold that item: it walks there, waits while someone else has the
  chest open, and spends three seconds at it with the lid up (with its own animations and sounds). It weathers like
  copper, a stage about every three weeks; honeycomb waxes it, an axe takes the wax off or scrapes a stage away, and
  lightning cleans it. Fully oxidized, it may freeze into a statue (keeping its name); statues come in four poses
  (using one turns it), weather too, give a comparator their pose, and an axe on a statue of new copper brings the
  golem back. An iron golem may give one a poppy for its antenna (shears take it off), and an empty hand takes what a
  golem carries
- copper weathering: blocks of copper and everything made of it (stairs, slabs, doors, trapdoors, bars, chains,
  grates, bulbs, lanterns, lightning rods, chests, statues) age by random ticks, held back by younger copper nearby
  and hurried by older copper; lightning that strikes copper makes it new and cleans the copper around. Waxing and
  scraping show their particles, and copper chests and statues keep what is in them when they change
- sulfur cubes: harmless cubes of jelly that hop about the sulfur caves, two to four at a time. A grown one hops after a
  block lying nearby (or a player holding one) and swallows it; then it lies still as a cube of that block, and the
  block decides what kind of ball it is: wood and wool bounce and float, ice slides far, honeycomb sticks, soul sand
  hardly moves, magma burns whoever touches it, TNT can be lit (flint and steel, fire, a blast, redstone) and blows up.
  Hits and arrows only throw it about, along the way you aim and harder the harder the blow, and walking into it
  shoves it along. Shears take the block back out, an empty bucket takes a grown cube along (block, name and all),
  dispensers feed blocks into one in front, and only a cube with a block in it can be put on a lead. Killed, a grown
  cube splits into two young ones; slime balls make a young one grow up
- thrown items: snowballs (knockback, and damage to blazes), eggs (a chick one time in eight, sometimes
  four), ender pearls (teleport, fall damage, now and then an endermite), bottles o' enchanting, splash and
  lingering potions with their clouds; dispensers throw them too
- leads: on animals, golems and boats, the rope with its sag, tied to fences with a knot (a click on the fence
  ties every mob and boat you hold), pulled along with the game's elastic pull, snapping past twelve blocks, kept in
  the save. Sneaking, a click on a mob or a boat ties what you hold to it, so a boat can tow animals and a happy ghast
  can tow boats, horses, llamas, camels and sniffers by four ropes from its harness
- the player in the inventory screen and the creative inventory, the mount in its inventory screen
- block entity models from the game's own model definitions: chests, shulker boxes, banners, heads and
  skulls, decorated pots, bells (they swing when rung), the books on enchanting tables and lecterns; the same
  models are used for these items in the inventory, in the hand and on the ground
- block models, per-face culling, ambient occlusion and smooth lighting, biome tint blending, fluid surfaces
- sky colour, fog, sun, moon, stars, clouds and the light map, driven by the game's timeline data
- the first person arm and held items, with the swing and re-equip animations
- particles: block fragments, the puff of a dying mob, hearts, critical hits, explosions, smoke and flames
  on torches and furnaces, lava sparks, redstone dust
- blob shadows under mobs and dropped items, flames on burning mobs, the red flash of a hit
- texture mipmaps and sprite animation; the terrain's texture filtering (none, RGSS or anisotropic) as 26.x does it:
  a linear sampler with the texels picked sharply up close and blended at their edges, over an atlas laid out again with
  room around the terrain's sprites (sixteen texels, thirty-two with 4x or 8x anisotropy), so that far terrain is smooth
  rather than jagged; changing the mipmaps or the filtering builds the atlas again when the video settings close
- the video settings as the game has them: the graphics presets (Fast, Fancy, Fabulous, Custom), render and simulation
  distance, smooth lighting, biome blend, clouds (fancy, fast or off, and their range), particles (all, decreased or
  minimal), entity shadows and entity distance, leaves cut out or solid, weather radius, the frame rate limit with the
  inactivity limit, chunks fading in, the autosave indicator; the online options (server listings, Realms news; the
  friends list needs a Microsoft account and is off)
- player movement: walking, sprinting (key, double tap and its time window), sneaking, step up, auto-jump,
  swimming, creative and spectator flight
- input: the game's key bindings and how each of them is read (held keys once per tick, clicks queued,
  keys released while a screen is open and picked up again after it), the debug key combinations, mouse
  turning with the game's sensitivity curve and the cinematic camera, the wheel with scroll sensitivity
- attack and use key timing (one block every six ticks while breaking in creative, every four while placing),
  both hands (the off hand is used when the main hand has nothing to do)
- placing blocks as the game decides it (BlockPlaceContext and canBeReplaced): one more pink petal, wildflower, leaf
  litter, sea pickle, candle or turtle egg into a block that has room for it (not while sneaking), from above or from
  the block beside it; snow layer on snow layer; the missing half of a slab; a free face of glow lichen, sculk vein,
  resin clump or a vine along the way you look; replaceable plants give way to other blocks but not to their own
  item; nothing is used up when a block would stay as it was. Scaffolding on scaffolding goes up the column, out
  along the top or (sneaking) out of the side, and a scaffold too far from a hold falls or breaks. Signs, banners,
  heads, torches, ladders, buttons, lanterns, bells, cocoa and the rest turn the way the clicked face and your look
  say. Bamboo starts as a shoot, pointed dripstone points away from where you look and merges with a tip from the
  other side, kelp and vines grow from a random age and turn the old tip to stem, concrete powder sets beside
  water, coral away from water dies a few seconds later. "The height limit for building is 319" at the top
- pointed dripstone: a stalactite drips what is over the block it hangs from (water, lava, or in the Nether lava
  when nothing is), fills a cauldron under it, dries mud above to clay, and under a dripstone block with water
  over it slowly grows down or raises a stalagmite under it until the two meet (sulfur spikes grow under sulfur).
  Take away what holds a stalactite and it falls, its tip hurting what it lands on; a stalagmite without its footing
  breaks
- cakes: a candle on a whole cake, slices that feed you (only when hungry), a candle blown out, the candle back when
  a candle cake is bitten. Lit candles flicker with flames and smoke
- flower pots take any plant that has a potted form and give it back; campfires cook up to four pieces of food (lit
  or not they take them; a dead fire lets the cooking fade), drop them done, and send up their columns of smoke (a
  tall one over hay); chiseled bookshelves take books into the slot you click (two rows of three), give them back,
  show which slots are full, feed comparators the slot touched last and work with hoppers
- the four game modes: survival, creative, adventure (no breaking or placing) and spectator (flies through
  blocks, opens containers to look), with the game mode switcher and "Allow Commands" per world. A spectator's
  number keys and middle button bring up its menu in place of the hotbar (Teleport to Player and Teleport to
  Team, greyed out with nobody else to visit; Close Menu), which fades away five seconds after the last key
- the chat with its history, scrolling and fading lines, and commands with the game's syntax, feedback and
  error messages
- third person views with the player model (walk cycle, arm swing, sneaking, swimming, held items)
- GUI: the Mojang Studios loading screen with its progress bar (fading into the title screen), title, world list
  (as in 26.4: the search box over the worlds by name or folder, each world's picture, name, folder with when it was
  last played, and mode; a click on the picture plays; Edit, Delete and Re-Create, which opens the creation screen with
  the world's name, seed, type and its settings, options, game rules as they are and data packs; with no world at all,
  Singleplayer goes straight to Create World), world creation, loading, game menu, options with the controls, mouse settings and
  key binds screens, inventory, crafting table, chest, furnace, creative inventory (item tabs, search,
  saved hotbars, survival inventory with the bin), game mode switcher, death screen (the score is the experience
  gained since the last respawn; Title Screen asks first, and a player who leaves dead finds the death screen again), hotbar with off hand
  slot, hearts, hunger, air and experience bars, messages above the hotbar, chat, F3
- toasts at the top of the screen as in the game (sliding in and out with their sounds, five slots, the rest waiting),
  and the tutorial of a new player: after a while the hints to move and look around, then in survival to find a tree,
  punch it, open the inventory and craft planks, each with a progress bar where the game has one, each gone as soon as
  it is done (the step is kept with the options, so it runs once). Options > Music & Sounds > Music Toast shows the
  song that starts (from the left, in changing colours) and the song playing on the game menu
- advancements (L, or Game Menu > Advancements): all of the game's advancements in their five tabs, each made the way
  the game makes it (every criterion trigger the game's advancements use: what is in the inventory, what was killed and
  how, the biomes and structures visited, blocks placed and items used on blocks, breeding, taming, trading, brewing,
  enchanting, fishing, effects, falls, lightning, the trips between the dimensions and so on). The screen is dragged or
  scrolled about and shows what the game would show (an advancement appears once its parent or grandparent is made,
  hidden ones once made), with the title, the progress and the description on hover. A made advancement brings its
  toast (the challenge sound for challenges), its message in the chat (game rule show_advancement_messages; the
  name shows the title and description when pointed at in the open chat) and its
  rewards (experience and the recipes it unlocks). /advancement grant and revoke (everything, only, from, through,
  until, one criterion) work as in the game. Progress is kept with the world
- the recipe book (the green book button of the inventory, the crafting table, the furnace, the blast furnace and the
  smoker): the recipes the player has unlocked in the game's tabs and groups, red where the items are missing, with
  the search box (item names, or an id after a colon), the filter for what can be made now, the pages and the box of
  every recipe of a group on a right click. A click puts the recipe into the grid (shift for as many as can be made,
  again for one more), or shows it faintly in the grid when the items are missing, cycling through what each slot
  takes. New recipes come with the "New Recipe(s) Unlocked!" toast and bounce once in the book. On a narrow window the
  book covers the menu, as in the game. Whether the book is open and filtered in each menu, and which recipes are still
  new, is kept with the world. /recipe give and take, and the game rule limited_crafting (only unlocked recipes craft)
- statistics (Game Menu > Statistics): the game's 76 general statistics (time played, distances by every way of
  moving and riding, jumps, damage dealt, taken, blocked and resisted, deaths, kills, the blocks and containers used,
  and the rest), and per item what was mined, broken, crafted, used, picked up and dropped, with the columns sorted by
  a click on their headers, and per mob how often you killed it and it killed you. They count as in the game (mined only
  with the right tool, crafted for what leaves a result slot, used for what an item did) and are kept with the world
- sounds: block step, break and place sounds and UI clicks, played from the game's sound events. Music as the game picks
  it (MusicManager): the background music of the biome you are in, creative and underwater music, the menu music, the
  pale garden's silence, the waits between songs. The biome's ambience: Nether loops and their additions, the cave
  mood sounds that come in the dark, the sounds under water and in bubble columns

## Fire

- flint and steel and fire charges start fires (and light campfires and candles); so do dispensers with
  flint and steel, and lava, which sets what burns around and above it alight
- fire ages, spreads to what burns within a block or two (further upwards), eats blocks away at the game's
  own rate for each kind (planks, logs, wool, leaves and the rest), sets off TNT and goes out when it has
  nothing left. It burns only within the game rule fire_spread_radius_around_player (128) of the player,
  slower in damp biomes (jungles, swamps), forever on netherrack. Soul fire on soul sand and soul soil
- fire clings to the sides of what burns, goes out when its footing goes, hurts and sets alight whoever
  stands in it, burns dropped items (not netherite), and is put out by punching it or by water
- checked against the real server for placement, survival and its shape (`fire_` scenes); the spreading is
  random in the game too, so it was only compared by eye

## Weather

- clear spells, rain and thunderstorms come and go at the game's own pace (ServerLevel.advanceWeatherCycle), and
  `/weather clear|rain|thunder [time]` and the game rule advance_weather work as in the game. Sleeping through a
  night stops the rain, and a thunderstorm is dark enough to sleep in and for monsters to spawn in daylight
- rain and snow fall in columns around you as the game draws them (snow where the biome and height are cold
  enough, nothing in deserts and savannas), splash on the ground (smoke on lava, magma and lit campfires), drip
  from leaves and are heard, muffled when they fall above you. The sky, clouds, fog and light darken, the fog
  closes in, the sun, moon and stars fade
- lightning strikes in thunderstorms (or `/summon lightning_bolt`): it flashes the sky, thunders, sets fires,
  hurts and burns, charges creepers (a blue swirl, and a blast twice as big). It goes for a lightning rod within
  128 blocks first, which then gives a signal for eight ticks and sparks
- rain puts out burning players, mobs and fire, keeps zombies and skeletons from burning in the sun, fills
  cauldrons (powder snow when it snows) and keeps farmland wet

## Redstone machines

Checked against the real 26.4 server tick by tick (`test/scenes.ts`):

- pistons and sticky pistons: what can be pushed, the 12 block limit, slime and honey blocks,
  quasi-connectivity, a sticky piston that lets go of its block on a short pulse. Moving blocks are drawn
  between ticks and push the player, mobs, items and primed TNT
- hoppers, droppers and dispensers with their menus: hopper timing (8 ticks an item, locked by a signal),
  items sucked in from above, droppers feeding containers. Dispensers shoot arrows and fire charges, place and scoop water
  and lava, light TNT, use bone meal and shears, put armour on the player and spawn mobs from eggs;
  anything else is thrown out
- comparators read containers (chests, barrels, furnaces, hoppers, droppers, dispensers), composters,
  cauldrons, beehives, end portal frames, respawn anchors and jukeboxes
- daylight detectors (both modes), target blocks (struck by arrows, fireworks, snowballs, eggs and potions),
  tripwire with hooks (shears cut it quietly), trapped
  chests, wooden buttons and pressure plates that feel arrows, items and mobs, bells rung by a signal,
  redstone ore that lights up when touched
- rails: they find each other and bend as they are laid, junctions switch with a signal, powered and
  activator rails pass their power along eight more rails, detector rails feel carts (and tell comparators
  how full a cart is)
- minecarts move as in the game, to the last digit: 75 carts over slopes, bends, powered rails, collisions
  and falls were compared with the real server after every tick (`test/t_carts.ts`). Ride them (the
  movement keys get a cart going, sneak to get out), push them, break them. Chest and hopper carts work
  with hoppers above and below the track, furnace carts run on coal, TNT carts go off on activator rails,
  when shot with a burning arrow or after a long fall (and spare the rails), a fast cart scoops up a mob.
  Dispensers put carts on rails. A command block minecart runs its command (as itself) on a powered activator rail, at
  most every four ticks, and a game master opens its screen; a spawner minecart (`/summon` with `SpawnData`) spawns
  its mob around it as a spawner does
- command blocks: impulse ones run once when powered, repeating ones every tick while powered or always active, chain
  ones after the block that points into them, conditional ones only when the block behind them succeeded. The screen
  (a creative player with cheats on) has the game's command suggestions, the last output with its time and the track
  output button, and the mode, conditional and always active buttons. A comparator reads how many commands
  succeeded, and what a command block says goes to your chat as `[@: ...]` while command_block_output is on. Only a
  game master places, breaks or uses command blocks. `/setblock` and `/summon` take their data (`Command`, `auto`,
  `TrackOutput`, `CustomName`)
- jigsaw blocks, with the game's edit screen: the target pool, the name, the target name, what the block turns into,
  the selection and placement priorities and (facing up or down) the joint type. Generate grows up to 20 levels of
  pieces from the pool, anchored by the piece's jigsaw of the target name where the block stands, keeping the jigsaws
  or not, as `/place jigsaw` does
- structure blocks, with the game's edit screen for each mode. Save takes the blocks of a box (up to 48 each way, offset
  up to 48 from the block) with their block entities' data and, when asked, the entities in it, and keeps it as a
  template of the world under its name (written as the gzipped NBT file the game writes, kept in the world's save);
  Detect finds the box from corner blocks of the same name within 80 blocks; Show Invisible Blocks marks the air,
  structure voids, barriers and lights in the box. Load places a template (the world's own, a data pack's or one of the
  game's, such as `minecraft:igloo/top`): the first press takes its size, the next places it, turned and mirrored as
  the buttons say, with entities if asked, with blocks left out below full integrity (by the seed, or by the time when
  it is 0), strictly (no updates) if asked. A rising redstone signal saves (in memory only, as in the game), loads,
  or lets a corner's template go; data blocks keep their word. The box (and the marks) show to game masters and
  spectators within 96 blocks, the edges from its corner red, green and blue as in the game. `/place template` takes
  the same templates, and its suggestions list them
- game tests, as the game has them: test instance blocks and test blocks with their edit screens, the test instances
  and test environments of the game and of data packs (`data/<namespace>/test_instance` and `test_environment`), and
  `/test` (`run`, `runmultiple`, `runthese`, `runclosest`, `runthat`, `runfailed`, `verify`, `locate`, `resetclosest`,
  `resetthese`, `resetthat`, `clearthat`, `clearthese`, `clearall`, `stop`, `pos`, `create`). `/test create` lays out
  a test (a bedrock floor in a box), Save Structure keeps what is in the box as the test's structure, and a block based
  test runs from its start block: a signal into an accept block passes it, into a fail block fails it with the block's
  message, into a log block logs. A test that runs is walled in by barriers (a ceiling unless it has the sky), starts
  after its setup ticks and fails when it neither passes nor fails in time; its block's beam goes grey while it runs,
  then green, red (a required test) or orange (an optional one). Tests run in batches by environment (game rules, the
  difficulty, the weather, the time of a clock, timelines, functions, all set up for the batch and put back after),
  laid out in rows when they have no block yet, retried or run again for flaky tests, and the chat gets the game's
  reports and summary. `/test pos` shows a position relative to its test for ten seconds. (Function tests other
  than `always_pass` are the game's development builds' only; tests run only in the dimension the player is in)
- boats and rafts of every wood, with and without a chest: placed on water or land facing the way you look,
  they float as in the game, to the last digit (25 boats dropped into water, sinking, sliding on ice, slime and
  soul sand, carried by currents and over waterfalls, over bubble columns and running into each other were
  compared with the real server after every tick, `test/t_boats.ts`). Row with
  the movement keys (the paddles splash in time, the view stays within 105 degrees of the bow), sneak to get
  out. Two seats (one in a chest boat), mobs that bump into an empty boat climb in (a villager stays in), and
  the hands are busy while rowing. Hit a boat five times to break it, open a chest boat by sneaking or with the
  inventory key while sitting in it; hoppers fill and empty chest boats, dispensers put boats on the water,
  boats run lily pads down. Boats and their passengers are saved with the world
- maps: an empty map becomes a map of the 128 by 128 blocks around you (on the game's grid) and fills in while you
  hold it, with the game's colours and shading (water by depth, ground by how it rises), your pointer on it (at the
  edge when you are off it, spinning in the Nether). Held in one hand or in both (tipping up as you look down), in
  item frames (green markers where they hang), banners marked on it by clicking them with the map (with their names).
  Copy maps by crafting them with empty maps, zoom out with eight paper (up to 1:16), and at the cartography table
  copy, zoom out or lock them. Explorer maps from shipwrecks, ruins and cartographers point at their structure over
  the sketch of the coast. Maps are kept with the world
- compasses and clocks: the needle points to the world spawn as you turn (swinging past and settling, as in the
  game), spins in the Nether and the End, and the clock shows the sun's place in the sky (spinning off the overworld);
  in the inventory, in hand and in item frames (turned with the frame). A compass used on a lodestone becomes a
  lodestone compass (with the glint; one of a stack becomes a compass of its own) that points there until the
  lodestone is broken, and the recovery compass points to where you last died
- bundles (all sixteen colours, dyed without losing what they hold): click a bundle on a stack to take in what fits,
  or a stack on a bundle to put it in; right click to let the newest (or selected) stack out. They fill by weight
  (a stack's worth in all, a bundle inside counts for a sixteenth plus its contents, shulker boxes never fit), with a
  fullness bar that turns red when full. The tooltip shows the contents in rows of four with a count of the rest and
  a bar marked Empty or Full; the scroll wheel picks a stack, which is named above and shown in the open bundle's
  icon. Holding use throws the contents out one stack at a time, and a bundle or shulker box that burns or is blown
  up as an item spills what it held
- fishing: cast the rod and the bobber flies out on its line, floats on the water, and fish come near (their
  wake runs in, some only look and splash); rain hurries them, a roof slows them and lure shortens the wait.
  Reel in during the bite for a catch from the game's fishing table (fish, junk, and treasure only from open
  water; luck of the sea and the luck effect shift the odds) with a little experience. The bobber hooks
  mobs, dropped items, boats and minecarts, and reeling pulls them closer; the rod wears down as in the game
- jukeboxes: discs play (also when a hopper or dropper puts them in) with the title on screen and notes
  rising, give full power while the song runs and tell comparators which disc it is. Note blocks show
  their note

## The Nether

- generated from the game's own Nether settings: the legacy random source and biome noises, terrain without
  aquifers, lava seas, the five Nether biomes with their decoration (basalt deltas and columns, blackstone
  blobs, huge crimson and warped fungi with their roots, vines and wart, glowstone, soul fire, quartz and
  gold ores, ancient debris). Checked against the real server in isolated chunks: 0 differ. Nether
  fortresses (built piece by piece as the game does, with blaze spawners and their chests), bastion
  remnants, nether fossils and Nether ruined portals
- nether portals: an obsidian frame lit with flint and steel or a fire charge fills with portal blocks
  (any size from 2x3 to 21x21), the purple swirl closes in while you stand in it, and after four seconds
  (at once in creative, both game rules) you arrive on the other side. The game's portal forcer looks for a
  portal near the matching spot (coordinates times or divided by eight) and builds one when there is none,
  so the trip back leads to the portal you came through. Breaking the frame empties the portal
- each dimension keeps its own chunks, mobs, items and portals in the save. The Nether has no sky, its own
  fog and lighting, no weather, and beds blow up in it. Dying there brings you back to the overworld
- lava there flows three times as fast and twice as far, water poured from a bucket hisses away, ice melts into
  nothing and wet sponges dry at once. Ash, white ash and spores drift through their biomes
- its mobs: zombified piglins (neutral until one is hurt, then the whole crowd around joins in, angry for half a
  minute or more), magma cubes, ghasts that drift about and shoot fireballs (hit one back to kill the ghast), blazes
  that rise above you and fire volleys of three small fireballs that set things alight, and wither skeletons with
  stone swords and the wither effect. They spawn by the Nether's own light rules, and fortresses bring their own
  crowd (blazes, wither skeletons) wherever their pieces stand. Structures now carry their own spawns everywhere:
  witches and black cats in swamp huts, nothing at all in ancient cities
- piglins, run on the game's brain (memories that run out, sensors, activities) as the game does: they leave you
  alone while you wear a piece of golden armour. Hand one a gold ingot (or drop it near one) and it looks the
  gold over for six seconds, then throws you what it bartered (the game's own bartering loot). They pick up the
  gold they love, better weapons and armour (and wear them), eat porkchops, and turn on whoever opens a chest,
  barrel or ender chest in their sight, breaks gold or a container near them, hurts one of them or wears no gold.
  Crossbows (drawn with their sounds, held loaded, shot at six degrees of wobble), golden swords raised to strike,
  and the odd golden spear that they charge at you with; they hunt hoglins together and now and then dance over a
  kill, flee zombified piglins, wither skeletons and soul fire, and open doors. Young ones now and then climb onto a
  young hoglin for a ride (onto each other too, three high at most). Outside the Nether they shake and
  turn into zombified piglins after fifteen seconds. Piglin brutes with golden axes guard the bastions around
  the spot they started on. Hoglins headbutt and toss you, fight as a herd and flee when outnumbered by piglins,
  keep away from warped fungus, nether portals and respawn anchors, breed on crimson fungus and turn into zoglins
  outside the Nether, which attack anything but creepers. Bastion remnants bring their own piglins, brutes and
  hoglins. Mobs now draw what they hold in either hand and the armour they wear
- crossbows: hold the use key to draw one (quick charge draws it faster, with its own sounds), it stays loaded,
  and the next use shoots. Its bolts are critical hits; multishot shoots three at once, piercing goes through
  mobs, and a firework rocket in the off hand is loaded and shot instead of an arrow
- firework rockets launched from a block, a dispenser or a crossbow: they climb (or fly straight when shot),
  leave sparks behind and burst into their stars (small and large balls, stars, creeper faces, bursts) with
  trails, twinkles and fading colours, the flash and the blast heard from afar a little later; the stars hurt
  what is close by
- spears: the attack key stabs everything along the spear's reach (once the swing has recharged; spears dig
  nothing), the use key holds it out for a charge that strikes what you run or ride into by the speed of the
  charge, knocks it back and throws riders off. Lunge throws you forward on a stab. First and third person
  animations for the stab and the charge
- striders walk on lava (half a block into it), go back to it when they are on land, where they turn grey,
  shiver and slow down, and hurt in water and rain. They spawn on lava seas, one in thirty saddled and ridden by
  a zombified piglin with a warped fungus on a stick, one in ten or so with a young strider on its back. Saddle
  one and steer it with a warped fungus on a stick across the lava
- happy ghasts: a dried ghast (found in fossils of the Nether) left in water soaks up a level every so often and
  in the end a ghastling floats out of it; out of water it dries out again. A ghastling follows players and the
  grown animals it sees, comes to a snowball and grows up faster for one. A grown one drifts about near the
  ground and its home, never into fluids or next to what hurts it, and comes to a snowball or a harness. Put a
  harness on it (sixteen colours) and ride it: it flies where you look, the jump key lifts it, it turns slowly
  after your view, and the goggles of the harness come down while you ride. It keeps still while you stand on top
  of it and for a moment after you get off, and then you can walk on it. It heals fast in the clouds or the rain;
  shears take the harness off. The camera stands further back while you ride one
- brewing stands with every brewing recipe of the game (awkward, mundane and thick potions, the effects, longer
  and stronger ones, corrupted ones, splash and lingering), fuelled with blaze powder (twenty brews each), the
  bubbles, the progress arrow and the sound when a brew is done. Hoppers fill them from the top and the sides and
  take the potions out below, and a comparator reads them
- glass bottles fill from water (by hand or from a dispenser), and a water bottle poured on dirt makes mud
- cauldrons: buckets of water, lava and powder snow fill them and empty them again, bottles take the water out a
  level at a time or pour it back, and the water washes the dye out of leather armour, the last pattern off a banner
  and the colour off a shulker box (it keeps what it holds). Water in a cauldron puts
  out what burns in it (a level of it goes), lava sets it alight and burns
- smithing tables: the netherite upgrade (the new piece keeps its enchantments, damage and name) and armour trims in
  every pattern and material, drawn on worn armour (in a darker shade on armour of the same material) and on the
  item icons, with their tooltips. The screen shows what each slot takes, crosses the arrow when nothing comes of
  it, and dresses an armour stand in the result
- stonecutters: every stonecutting recipe of the item put in, chosen from a scrolling list, made one at a time or
  all at once with a shift click
- the way to the End: eyes of ender fly off toward the nearest stronghold (and break, or drop to be picked up again),
  go into the end portal frames, and a full ring of them opens the end portal with its starry surface. Through it,
  the End: the main island with its ring of obsidian spikes (two of them caged in iron bars, fire on every top), the
  outer islands with their highlands, midlands, barrens and small islands, chorus plants, gateways back to the middle,
  the End's sky, and the obsidian platform you arrive on. Leaving through an end portal in the End takes you home
- chorus plants and flowers: they grow, branch out and die off, need their support, and break when an arrow hits the
  flower. Chorus fruit teleports you to a random spot nearby
- the ender dragon fight: the dragon circles the spikes, strafes you with fireballs that leave clouds of breath, lands on
  the exit podium to roar and breathe fire, charges, knocks you aside with its wings and bites, breaks through blocks,
  and heals from the nearest end crystal by its beam. Blows on the head and neck count in full, elsewhere a quarter.
  End crystals spin on their spikes and blow up when hit, shot or snowballed (breaking the one healing the dragon hurts
  it). The boss bar, the fog and the dragon music while it lives. Killed, it flies to the podium and dies in rays of light
  with its experience; the exit portal opens, the dragon egg appears on top (it teleports when clicked) and a new end
  gateway opens with its beam, leading out to the outer islands (an exit gateway is built there, back to the middle).
  The middle of the main island stays loaded while you are in the End, so the fight starts on arrival. The first trip
  home through the exit portal shows the end poem and the credits. Four end crystals on the exit portal bring the
  dragon back (the spikes are rebuilt)
- end cities on the outer islands, the same as the game's for the same seed: towers, bridges, fat towers, now and then
  a ship with a dragon head, loot chests, the ship's potions and its elytra in an item frame. End rods give off their
  specks
- shulkers: they hold on to any face of a block, peek out now and then and open up to shoot homing bullets that make
  you float (shoot the bullets down, or hit them); closed they shrug off arrows, hurt they teleport, and a bullet into
  an open one may split off another. You can stand on them, and the lid pushes what is in its way
- elytra: jump in the air with an elytra on to glide, faster as you dive and slower as you climb, wearing down a little
  every second; hitting a wall too fast hurts. A firework rocket used while gliding drives you on (one with stars
  hurts). The wings show on your back in the third person view, and the wind gets louder as you speed up
- item frames and glow item frames: on any face of a solid block, they take an item, turn it an eighth at every use,
  give it back when hit and drop when hit again, when their block goes or in a blast. A comparator behind the block
  reads how far the item is turned
- paintings: the largest picture that fits where you put one up, over solid blocks; they drop when hit, when a block
  behind them goes or in a blast
- books: a book and quill opens to be written in, page by page (up to a hundred pages of fourteen lines; the arrows or
  Page Up and Page Down turn them, and a new page comes after the last). Done keeps what is written, Escape throws it
  away, Sign asks for a title of up to fifteen characters and turns it into a written book by you, which can only be
  read. A written book (an original or a copy of one) and books and quills in a crafting grid make copies, one
  generation on, and the original stays in the grid
- lecterns: a book put on one lies open there; using the lectern opens it to read, turning its pages for everyone
  (with a rustle and a redstone pulse of two ticks, strong into the block below), and Take Book takes it off. A
  comparator reads how far into the book it is open (1 on the first page, 15 on the last), and the book drops when
  the lectern is broken
- shelves: three places on the front, each holding a whole stack, which show on it. Using a place swaps it with the
  stack in your hand (an empty hand takes it). Powered by redstone, shelves side by side that face the same way join
  into a row of up to three, and using any of them swaps the whole row with your hotbar (a shorter row with its right
  end). A comparator behind a shelf reads which places are filled (1, 2 and 4); hoppers fill and empty them
- crafters: nine slots that a click on an empty one switches off (and on again). A rising redstone signal crafts four
  ticks later what the grid makes, one of each ingredient used up; the result (and the buckets or bottles that
  ingredients leave) goes into the container in front, or is thrown out of its face with a puff of white smoke. The
  screen shows the result it would craft and whether it is powered. Hoppers fill the slots evenly and skip the switched
  off ones, and a comparator counts the slots that are filled or switched off
- armour stands: placed facing you (in steps of 45 degrees) where they fit. Armour, a pumpkin or a head goes on with
  a click, into the slot it belongs to, and comes off with an empty hand by where you click; one summoned with arms
  holds things in both hands. Hit once it wobbles, hit again within a quarter of a second it breaks and drops itself
  (with its name) and all it held; creative breaks it at once, an arrow or a blast too, and fire burns it down. Nothing
  else harms it, no mob minds it, and middle click picks it. Small stands, poses, invisible ones and markers (no box,
  just a name floating in the air) come from `/summon`
- display entities (`/summon block_display`, `item_display` and `text_display`): a block, an item in any display context
  or a text (wrapped at its line width, aligned, with a background colour, opacity, shadow, see-through) drawn through its
  transformation (translation, rotations as four numbers or an angle and axis, scale, or a matrix of sixteen numbers),
  turned to its billboard (fixed, vertical, horizontal, center), at a brightness of its own if it has one, with a shadow
  and a view range. A change to the transformation, shadow, opacity or background eases over its interpolation duration
  from its start, and a move over its teleport duration. Displays can ride anything (`/ride`), and an item display's item
  is its `contents` slot for `/item`
- interactions (`/summon interaction`): an invisible box of a width and height that keeps the last player to hit it and
  to use it (with the time), for `execute on attacker` and `on target`; the arm swings only if it responds. Markers keep
  nothing but their data and tags
- cushions (sixteen colours, crafted from wool): put on top of a block at the height clicked, turned the way you face, where
  something holds them up from below and they are neither buried nor smothered, and not on another cushion (a cauldron,
  hopper or composter by its collision shape). Use one to sit on it, sneak to get up; it breaks and drops itself (with its
  name) when hit, in fire or lava, struck by lightning, in a blast, and when what holds it up goes. Middle click picks it
- the world border (`/worldborder`), one for each dimension: a wall nothing that moves near it passes from inside (players,
  mobs, vehicles, dropped items), shown as the forcefield on the sides within the render distance (blue while it keeps
  still, green while it grows, red while it shrinks), and a red vignette within its warning distance (or within what a
  moving border covers in its warning time). Outside it, beyond its damage buffer, a player takes its damage per block;
  blocks and entities out there cannot be dug, used or hit, arrows and tridents bounce back off it, other projectiles stop
  there (an ender pearl brings its thrower to it), pistons do not push there, nothing ticks or spawns there, and portals,
  respawning, beds, chorus fruit, endermen, shulkers and dismounting keep inside it
- custom boss bars (`/bossbar`): kept with the world, shown at the top of the screen to the players they list while visible,
  in their colour and style (a plain bar or 6, 10, 12 or 20 notches), at their value over their maximum, in the order they
  appeared (the bars of raids, the dragon and withers among them)
- the tick rate (`/tick`): the world runs at the rate set (the client keeps to twenty ticks a second, or slows down with a
  lower rate), can be frozen (then only the player moves, with what it rides, and picks things up), stepped on a number of
  ticks at a time, or sprinted through a number of ticks as fast as they go (with the report at the end); `/tick query`
  gives the times the last hundred ticks took. `/debug start` and `stop` time the ticks, `/stopwatch` keeps real time with
  the world (standing still while it is closed). With no flight recorder and no network, `/jfr`, `/publish` and
  `/fetchprofile name` and `id` fail as they would on a server without them
- attributes (`/attribute`, and the `attributes` of a mob's data): every attribute of the game with the base values its
  kinds have (read from your own game files by the setup), the bases the game sets for a mob itself (a slime's by its
  size, a horse's at random, a tame wolf's), and bases and modifiers of your own on the player or any mob. Scale grows or
  shrinks the box, eyes, model, shadow and camera distance (the player's as well); gravity, jump strength, step height,
  speed, max health, armour, attack damage, reach, mining speed, safe fall distance and the rest take effect as they do
  in the game
- `/spreadplayers`: spreads entities (or teams of them) at random within a square on safe ground, keeping them apart,
  under a height as well if given; far places are looked at without loading the world there first
- spectating: a spectator who clicks a mob (or uses `/spectate`) sees through its eyes, turning as its head turns, until
  the mob is gone or sneak is pressed. In first person a creeper's sight is green and coarse, a spider's (and a cave
  spider's) many-eyed and blurred at the edges, an enderman's inverted (F4 turns that off and on); F5 shows the mob
  from behind. The post effects run the game's own shaders (`post_effect` and `shaders/post`, read from your files by
  the setup), and `/posteffect` puts any of them over the player's view (kept with the player, gone after a death)
- dialogs (`/dialog show`, one of the game's or one written out, and `/dialog clear`): notices, confirmations, lists of
  actions and of other dialogs, with their title, the warning button beside it, messages (wrapped, with clickable text) and
  items in a column that scrolls, and inputs: text boxes (one line or many), check boxes, cycling options and sliders. A
  button runs a command (with the values of the inputs put into its template), opens a link, a dialog or the chat, or copies
  to the clipboard; then the dialog closes, stays or waits. Commands a click wants to run ask first when they need more
  than the least rights or would speak in the player's name, as in the game. A data pack's dialogs in the tag
  `pause_screen_additions` get a button on the game menu (the dialog's own, or Custom Options with the list of them), and
  those in `quick_actions` open with the Quick Actions key (G)
- written books show their pages as the text components they are: colours and styles, hover text by the pointer, and
  clicks that turn to a page, run a command (the book closes; a command that needs more rights or speaks in the
  player's name asks first), open a link, copy or show a dialog. A lectern's book turns its page for everyone
- data packs: a world's packs are chosen on the Data Packs screen (Create World, More; or Edit on the world list, where
  it takes the place of Open World Folder, as there is no folder here). Drop pack zips or pack folders on the window, or
  pick zips with Open Pack Folder, then move them across and up and down with the arrows on their pictures, as in the
  game (a pack made for another version is red, and asks first). From a pack: its loot tables, predicates, item
  modifiers, recipes and advancements (a pack's in place of the game's of the same id; an advancement's function reward
  runs as the player), its tags of items, blocks, entity types and functions (laid over the game's own, so what refers to
  a tag sees the change; a tag that names what is not there is left out), the registries of the world, read when it opens
  as the game reads them (dialogs, enchantments with their effects, jukebox songs, armour trims, paintings, banner
  patterns, goat horn instruments, villager trades and trade sets, trial spawners, sulfur cube archetypes, damage types
  (their death message, exhaustion, difficulty scaling and hurt sound; `/damage` takes a pack's), chat types (how chat,
  `/say`, `/me`, `/msg` and `/teammsg` put their messages), the mob variants of wolves, cats, pigs, cows, chickens,
  frogs and zombie nautiluses with their sound variants (a spawning mob takes the variant whose spawn conditions of the
  highest priority hold, by biome, moon brightness or structure; a pack's variant shows the picture its asset id names,
  from a resource pack when the game has none), and their tags), its world generation, read as the world opens and
  before its generator starts (density functions, noises, noise settings, material rules, biomes and biome tags,
  features, placed features, carvers, block state providers, processor lists, dimension types, and dimensions: one of
  the game's own three in place of the world type's, or a pack's own (`/execute in <pack>:<name> run tp ...` takes you
  there, and it keeps its own chunks), each with its dimension type and its generator: the noise with its noise settings
  and biome source (multi noise with the pack's own biomes and parameters or a preset, a fixed biome, a checkerboard of
  biomes, or the End's), superflat with the pack's layers, biome, lakes and features, or the debug world (every block
  state on a grid at y 70, over barriers; nothing in it changes or ticks, as in the game); the order features are placed
  in is worked out again for the biomes, as FeatureSorter does; its block tags, which the generator tests blocks against
  (ores' targets, what features may replace, what carvers leave), again for the chunks made after a `/reload`; and its
  structures: structures, structure sets, template pools and structure templates, for the world's generation, `/place`,
  `/locate` and jigsaw blocks). A dimension type taller than the -64 to 320 a world holds here is cut to it. And its
  functions: functions (lines read once,
  `#` comments, lines joined by a backslash, macros with `$` and `$(name)` filled in from
  `/function ... {...}` or `with` a block, entity or storage), `/function` (with "Function x returned n"), `/return`
  (`value`, `fail`, `run`), `execute if|unless function`, `/schedule`, `/reload` and `/datapack` (`list`, `enable` with
  `first`, `last`, `before`, `after`, `disable`, `create`), the `#minecraft:load` tag after each reload and
  `#minecraft:tick` every tick. Commands run in the game's queue: depth first, with `max_command_sequence_length` as the
  limit (a function that calls itself stops there, as in the game), the result of each function passed back up. Items
  keep every component they are given (`custom_data`, `lore` and the rest), in their data and when they stack, even
  those this port does nothing more with
- resource packs: Options, Resource Packs... chooses them as the Data Packs screen does (drop pack zips or folders on the
  window, or pick zips with Open Pack Folder). The game's own built-in packs come from the launcher's assets when the
  setup finds them (Programmer Art and High Contrast; the High Contrast accessibility option puts that pack in use or
  takes it out). Default can be moved up over the others, as in the game, and then its files win. The choice is kept in
  the options, and on Done the resources load again under the Mojang Studios screen, which fades in over the menu (F3 + T
  and a change of language load them again too). From a pack: the pictures of blocks and items at the pack's own size
  (16 to 256 pixels; their transparency decides the layer of their faces, and their `.png.mcmeta` animation, mipmap
  strategy and alpha cutoff bias count), block and item models (a pack's parent model changes every model that inherits
  from it; a sprite no pack or atlas has shows the missing texture), block state definitions (stacked: the states a
  pack's variants leave out keep the models from below), item model definitions, the pictures of entities, particles,
  paintings, maps, the weather, the sun and moon, the clouds and the interface (its sprites, and sprites of its own such
  as an item's `tooltip_style` background and frame, with their nine-slice scaling; menus, containers, signs,
  the title logo and panorama, the overlays and the font sheets, whose characters are measured again on a pack's
  sheet), the biome colour maps, sounds.json and the sound files (an event marked `replace` starts again), the language
  strings of every language and the splashes; overlays for this version are laid over the pack. Also from a pack:
  - fonts: every font (`font/<name>.json` of any namespace), each a stack of the packs' definitions over the game's (the
    top pack's first), with bitmap sheets (in their own colours, measured as the game measures them), spaces, references
    to other fonts, unifont `.hex` files in a zip, and TrueType fonts, drawn by the browser from the pack's `.ttf` at the
    size, oversampling and shift asked for (without the characters of `skip`). Force Unicode Font and Japanese Glyph
    Variants pick the providers their filters ask for. Text takes the `font` of its component wherever text is drawn: the
    chat, signs, names over heads, books, an item's lore (and its name, from a server), titles, the boss bar and the
    rest; the game's own fonts are there too (`minecraft:alt` of the enchanting table, `minecraft:illageralt`,
    `minecraft:uniform`), and a font there is not draws the missing box, as the game does. Obfuscated text draws random
    characters of its font of the same width
  - equipment: `equipment/<name>.json` of any namespace, the layers armour, elytras, horse, wolf and nautilus armour,
    llama carpets, harnesses and saddles show (textures under `textures/entity/equipment/<layer type>/` of their
    namespace, dyeable layers, the player's own elytra, trim overrides); an item's `equippable` component names the
    asset it is worn as, so armour of a pack's own shows on players, mobs and armour stands, in multiplayer too
  - shaders: the post effects (`post_effect/<name>.json` and the shaders and includes they use: the blur behind menus,
    the views of a creeper, spider or enderman in spectator mode, the outline of glowing entities), and the terrain's
    core shader (`shaders/core/terrain.vsh` and `.fsh`, or an include they use), which draws the chunks. The game's
    shaders are desktop GLSL; they are turned into WebGL's as they load (their uniform blocks set as uniforms, their
    integer vectors made float ones, as WebGL will not mix the two). A shader that still will not compile leaves the
    game's own in its place, with a warning in the console
- click events in text: in the open chat (and in dialogs) text with a click event runs its command, suggests it into the
  chat line, opens its link (asking first if the chat options say so), copies its text or shows its dialog
- the locator bar: living things that transmit a waypoint (the waypoint transmit range attribute, set with `/attribute` or
  in their data) show as dots in the bar where the experience bar is, in their direction within sixty degrees of the
  view, tinted (their own colour, their team's, or one from their UUID), their sprite by distance, with an arrow when
  above or below the view; a carved pumpkin or a head hides the wearer. `/waypoint` lists them and sets their colour and
  style. The experience bar comes back for five seconds when the experience changes, the jump bar while a jump charges
- `/forceload`: chunks kept loaded and ticking however far away the player is (their mobs, blocks, random ticks and the
  ring of chunks around them), up to 256 at a time, kept with the dimension. Only the dimension the player is in runs
- mannequins (`/summon mannequin`): a figure with a player's body in the first default skin (or a skin texture its
  profile names), standing, crouching, swimming, gliding or sleeping as its data says, with the layers of its skin it
  shows, the hand it favours, what it wears and holds, and a label under its name ("NPC", one of its own, or none). It
  falls, is pushed and can be hurt like any living thing, unless it is immovable
- invisible mobs (a potion of invisibility, a wandering trader at night) show only what they wear and hold, and their
  eyes: no body, no shadow, no name. A spectator sees them faintly. Mobs and stands wearing an elytra show its wings
- signs and hanging signs: a sign put up opens for writing (four lines, as wide as the board allows, with the cursor,
  selection and clipboard keys of the game); using one again edits the side you face. Dyes colour the text, glow ink
  makes it glow (outlined up close), an ink sac takes the glow away and honeycomb waxes the sign against changes
- powder snow: you sink into it (a fall of more than two and a half blocks lands on it first, and takes no damage),
  it holds you back, throws up flakes as you wade, fogs the view from inside and slowly freezes you: frost creeps over
  the screen, you slow down, and once frozen through it hurts every two seconds. Leather armour keeps the cold out;
  leather boots walk on top of it and climb out of it. Burning, you melt it as the fire goes out. Mobs freeze too (five
  times as hard for blazes, magma cubes and striders), shake when frozen through, and a skeleton stuck in it turns into
  a stray. Cobwebs and berry bushes now hold the player back as well
- the spyglass: up to the eye, the view narrows to a tenth inside its frame and turns slower; the arm goes up in the
  third person view. A carved pumpkin worn shows its blur, and the edges of the view darken in dark places (the vignette)
- name tags: a name tag renamed in an anvil names a mob, which then stays; its name shows over it while you look at it
  (faintly through walls). Dinnerbone and Grumm turn upside down, a sheep named jeb_ cycles through the colours and a
  rabbit named Toast looks like one; a named mob that kills you is named in the death message
- respawn anchors: glowstone charges them (by hand or from a dispenser), and in the Nether a charged one sets your respawn
  point there; dying, you come back next to it for a charge. Used anywhere else it blows up. Charged, it glows, hums and
  gives off purple specks
- shulker boxes: 27 slots that open when there is room for the lid (which rises and turns), take anything but another
  shulker box (hoppers too), and keep what they hold when broken: the box carries it, lists it in its tooltip and puts
  it back when placed. A creative player breaking a full box still gets it. Containers renamed in an anvil keep the name
  as the title of their screen
- the totem of undying: held in either hand it saves you from a death (not from the void), with a heart left,
  regeneration, absorption and fire resistance, its burst of green and gold, and the totem rising before your eyes
- beacons: on a pyramid of iron, gold, emerald, diamond or netherite blocks (one to four levels) a beacon shines its
  beam into the sky, tinted by stained glass and panes above it, and every four seconds gives the players near (ten
  blocks a level, any height) the power chosen in its menu for an ingot, an emerald or a diamond: speed or haste,
  resistance or jump boost, strength, and with four levels regeneration or the primary power at level II
- conduits: in a 3x3x3 of water framed by at least sixteen prismarine blocks or sea lanterns in the rings around it, a
  conduit wakes (its cage turns, the current wraps it, its eye watches you) and gives conduit power to players in water
  or rain nearby (16 blocks for every seven frame blocks); with all 42 its eye opens and it strikes the monsters in the
  water within eight blocks
- tridents: held back for half a second and let go, a trident flies (keeping its speed under water), strikes for eight
  (impaling adds against what lives in water), drops off what it hit and sticks where it lands; a creative player keeps
  the one in hand. Loyalty brings it back through anything, faster the higher it is, and drops it where it is if you
  die. Channeling calls lightning down on what it hits in a thunderstorm under the open sky, and on a lightning rod it
  strikes. Riptide, in water or rain, flings you along the look in a spin that strikes the first mob in the way (and
  ends against a wall), with the whirl of water around you in the third person view. Drowned holding a trident throw
  one every two seconds from ten blocks. Animals now flee every kind of harm the game says they flee
- the mace: swung while falling more than a block and a half it smashes, adding four a block for the first three
  blocks fallen, two for the next five and one beyond (critical as usual), stops your fall, throws back everything
  within three and a half blocks of the victim with a ring of dust, and spares you the fall damage from above where you
  struck. Density adds to every block fallen, breach takes armour's share away, and wind burst throws you back up in a
  gust (higher with each level), still without the fall damage when you come down where you started
- wind charges: thrown (half a second apart) or dispensed, they fly straight on and burst into a gust where they hit:
  no harm, a push for everything near (a wind charge at your feet throws you up, and the landing from above where it
  burst does not hurt), and doors, trapdoors, fence gates, buttons, levers, bells and candles are worked as by a hand
- spectral arrows: they trail white specks and make what they hit glow for ten seconds. Anything with the glowing
  effect shows a white outline, through walls too. Arrows that hit you stay stuck in your body (seen in the third
  person view) and fall out one by one
- the wither: three wither skeleton skulls on a T of soul sand or soul soil (in any direction, from your hand or a
  dispenser) build it. It swells for eleven seconds while it heals, then blows up and goes after everything alive
  that is not undead: the middle head fires at its target every two seconds, the side heads at targets of their own
  (and, idle too long, a blue skull that breaks even obsidian). Skulls hurt, wither you and blow up; it heals a point a
  second, breaks out of whatever it is in when hurt, and at half health its armour shimmers and turns arrows. Its purple
  bar darkens the world. It drops a nether star, and whatever it kills leaves a wither rose
- night vision now lights up the world (and the fog), flickering in its last ten seconds; monsters, villagers and bats
  make their sounds as often as in the game
- banners: the loom weaves a pattern in the colour of a dye onto a banner (the patterns that need no item, or the one a
  banner pattern item gives), six to a banner, with the result shown on the flag. Patterns show on placed banners (the
  end city's too), in your hand, in item frames and on icons, and are listed in the tooltip. A patterned banner with a
  plain one of its colour makes a copy, a banner with a shield decorates the shield, and a cauldron of water washes the
  last pattern off
- signs, hanging signs, banners, heads and coral fans now go on walls as well as on the ground (or a ceiling, for
  hanging signs), in the direction you look; heads turn their face to you
- illagers: pillagers (they charge and fire their crossbows, and spawn around pillager outposts), vindicators (an axe;
  one named Johnny goes after everything), evokers (lines and rings of fangs from the ground, vexes that fly through
  walls, and the wololo that turns blue sheep red), ravagers (they charge through leaves, and a shield block stuns
  them before they roar and fling everything near away) and the illusioner, summoned with a command: a bow, a spell
  that turns it invisible as four of itself that scatter when it is hit, and blindness on harder ground. Witches drink potions and heal other raiders. Captains wear
  the ominous banner on their heads and drop an ominous bottle
- raids: drinking an ominous bottle gives Bad Omen (level I to V), which in a village becomes Raid Omen and after
  thirty seconds a raid, announced by a horn: waves of pillagers, vindicators, evokers, witches and ravagers (a pillager
  or vindicator riding it) as the game counts them for the difficulty, with a bonus wave at higher omen levels, under
  the raid bar. Villagers hide in their houses and ring the bell, and a rung bell makes the raiders near glow. A wave
  that loses its leader fetches the dropped banner. Win and the villagers celebrate with fireworks while you get Hero
  of the Village (better prices); lose every villager and the raid is lost. Raids are kept in the save. Game rule `raids`
- patrols: by day, every ten minutes or so, a few pillagers behind a captain walk the land far from villages and attack
  when you come close. Game rule `spawn_patrols`
- ocean monuments, as the game builds them: the prismarine building on the floor of deep oceans with its wings, arches,
  penthouse and the grid of rooms joined at random (sponge rooms, the core with its gold), filled with water; checked block
  for block against the real server. Guardians spawn in them: they swim about, put out their spikes when still (and hurt
  what strikes them then), and charge a beam for four seconds before it strikes, with the rising hum. Three elder
  guardians guard each monument, keep near their post and every minute curse the players within 50 blocks with Mining
  Fatigue III (the ghost before the eyes, and the sound)
- woodland mansions in dark forests and pale gardens, as the game builds them: the grid of corridors and rooms laid out
  at random from the entrance, three floors of rooms (with the secret rooms and the stairs up), outer walls, roofs,
  carpets and inner doors from the game's mansion templates, cobblestone under it down to the ground; the evokers and
  vindicators in their rooms, allays in their cell, the mansion's loot chest. Checked piece for piece and block for
  block against the real server. Cartographers' woodland explorer maps now lead to one
- `/locate structure <structure or #tag>` finds the nearest one, as the game searches; `/locate biome` searches the
  biome source in the game's spiral out to 6400 blocks (each column at heights out from yours), `/locate poi` the points
  of interest within 256 blocks of the loaded world (beds, job sites, bells, hives and nests, portals, lodestones,
  lightning rods). A click on the coordinates puts a teleport there into the chat line
- `/compute` gives what a number provider (by name or written out) comes to for the world, a block or an entity, as an
  integer or a float (scaled), and `/data modify ... compute` stores it; `/execute if slots` counts the slots a slot
  range names and `if stopwatch` tests the seconds a stopwatch has run; `/swing` takes the kind of swing (`whack`,
  `stab` or `none`) and its length
- `/debug function <function or #tag>` runs the functions with every command, result, call, error and message written
  down as the game writes its trace, and saves the trace as a download (`debug-trace-<date>.txt`)
- bees: nests on trees (with two or three bees inside) where the game puts them, and on trees grown from saplings near
  flowers; beehives to craft. Bees fly out to the flowers near their hive, gather nectar for twenty seconds or more,
  drip it on the way back, help the crops below them grow and bring it home, where it becomes honey (a full hive drips).
  They stay in at night and in the rain, and a bee with no hive looks for one. Shears take honeycomb from a full hive and
  a bottle takes honey; without a lit campfire below, the bees come out angry, as they do when you break their hive
  without silk touch, blow it up, set fire beside it or hurt one of them. A sting poisons and leaves its stinger in you,
  and the bee that stung dies within a minute. Silk touch (or creative) keeps the bees and honey in the item, shown in
  its tooltip. Bees breed with flowers; a wither rose withers them and an open eyeblossom poisons them. Their buzz rises
  with their speed
- the difficulty: Peaceful, Easy, Normal or Hard, chosen when you create a world and changed in World Options (in the
  pause menu, where you can also lock it for good) or with `/difficulty`. On Peaceful the hostile mobs vanish and none
  spawn, your health and food come back by themselves and you never get hungry; on Easy mobs (and explosions) hurt you
  less, on Hard half as much again. Starving stops at five hearts on Easy and at half a heart on Normal, and goes on
  to the end on Hard. Raids have three waves on Easy, five on Normal and seven on Hard. On Hard skeletons shoot twice
  as fast, poison and wither last longer, guardians' beams hurt more, a hurt zombie may call others out of the dark
  (each call makes the next less likely), some zombies break down wooden doors and some spiders carry an effect for
  good; on Easy zombies never turn the villagers they kill. Arrows, crossbow bolts and tridents from mobs are more
  precise and hurt more the harder it is. The F3 screen shows the local difficulty
- the regional difficulty, as the game reckons it: it rises with the age of the world, the time you spend near
  a place (kept with each chunk), the moon and the difficulty. By it, zombies, husks, zombie villagers, skeletons, strays, bogged and
  parched now and then spawn in armour (leather, copper, gold, chainmail, iron, now and then diamond), their gear may be
  enchanted, and many of them pick up what lies near them when it is better than what they have: armour, weapons (a
  skeleton prefers a bow), or anything for an empty hand. What a mob picked up always drops when it dies; its own gear
  drops now and then when you killed it. A helmet keeps the sun off a zombie or skeleton (and wears down), armour wears
  down under blows and breaks, and an enchanted weapon hits harder (sharpness) or sets alight (fire aspect)
- enchanted items shimmer in the world as they do in the inventory: in the hand, on the ground, in item frames, and on
  the armour and elytra the player and mobs wear
- turtles: they spawn on beaches and remember the beach they hatched on. Fed seagrass, two of them breed and one carries
  eggs back to its home beach, digs in the sand and lays one to four eggs there. The eggs crack at night and hatch
  into babies that head for the water; trampling and falling on them breaks them, and zombies and drowned seek them out
  to stomp on them. A baby that grows up drops a scute (for turtle shells, which let you breathe under water a little
  longer), lightning kills a turtle and leaves a bowl, and eggs stack when you place more on the same block
- allays: they sit in the cages of pillager outposts. Hand one an item and it flies off after every matching item it
  sees within 32 blocks, picks it up and throws it to you; take its item back with an empty hand. A note block you
  play becomes its target for thirty seconds (it hears the vibration, shown as the particle, if no wool is in the
  way), and it keeps tossing what it finds onto it. Near a playing jukebox it dances, and an amethyst shard then makes
  a second allay (once every five minutes). It heals over time, flies, and cannot be hurt by the player it serves
- creaking hearts and creakings: a heart between two pale oak logs of its axis lies dormant by day and wakes at night.
  Awake, with a player within 32 blocks, it raises a creaking nearby that guards it. A creaking cannot move at all while
  you look at it (glass does not hide it, a carved pumpkin on your head does once it is awake); a look from within
  twelve blocks wakes it, and then it stalks you whenever you look away. It cannot be hurt: a blow only makes it shudder,
  while its heart calls out with trails of light and grows resin on the logs around it. Break the heart (or blow it up)
  and the creaking twitches and crumbles; a natural heart gives experience. At dawn, or more than 34 blocks from its
  heart, the creaking sinks away. A comparator reads how near the creaking is. One from a spawn egg dies at a blow
- eyeblossoms open at night and close at dawn, each one setting off the others around it, with a little trail of light;
  potted ones too
- spore blossoms shed green specks that sink from the flower, and fill the air below and around them with more that
  drift for half a minute or so (a thousand at most, as in the game)
- archaeology: hold use with a brush on suspicious sand or gravel (desert pyramids and wells, trail ruins, ocean
  ruins) and it is brushed every half second, dust flying off the face; what is buried shows more and more as it comes
  out of that face, and the tenth brush frees it and leaves plain sand or gravel. Stop for two seconds and the dust settles
  back. Suspicious blocks fall like sand, and lose what they hid when they do
- decorated pots: four bricks or pottery sherds in a diamond make one with those on its sides (shown on the pot, in the
  hand and in the tooltip). A pot holds a single stack: what you put in makes it rock with a puff of dust and a sound
  that rises as it fills, anything else makes it turn. Hoppers fill and empty it and comparators read it. Broken with a
  tool it shatters into its sherds and what it held; by hand (or with silk touch) it drops whole. Arrows shatter it too
- sniffers: they hatch from sniffer eggs (dug out of the suspicious sand of warm ocean ruins), which crack twice and
  hatch after twenty minutes, ten on moss. Now and then a grown one sniffs the air or takes a long sniff, then walks to
  a patch of dirt, grass, moss or mud it has not dug before, searches it nose down, digs, and comes up with torchflower
  seeds or a pitcher pod, then stands up happy and rests for eight minutes. Torchflower seeds tempt them, and two fed
  ones lay an egg instead of having a young one. Their young take two days to grow up
- breezes (spawn eggs for now; trial spawners come next): they fight only players and iron golems. A breeze charges up
  and fires wind charges whose gust throws you high into the air, leaps in high arcs to land behind you, and slides
  about you on its whirlwind when you are close. Arrows, snowballs, fireballs and the like bounce back off it; wind
  charges hit it, and nothing another breeze does can hurt it. It takes no fall damage
- trial spawners and vaults (trial chambers): a trial spawner wakes when it sees a player within fourteen blocks (not
  in creative) and sends its mobs a few at a time, its mob spinning inside. Once all of them are dead it ejects a
  reward for each player who took part (a trial key or supplies) and cools down for half an hour. A vault opens for a
  trial key once per player and ejects its loot one item at a time, showing what it holds while someone is near; a
  second key from the same player is refused with a sound
- ominous trials: an ominous bottle's Bad Omen turns into Trial Omen when a trial spawner sees you (fifteen minutes a
  level). The spawner turns ominous: its mobs come in trimmed armour with better weapons, and every eight seconds an
  ominous item spawner appears over a fighter and drops lingering potions, arrows, fire charges or wind charges. Its
  rewards come from the ominous tables, and ominous vaults take ominous trial keys
- loot tables now set potions, durability, names, armour trims and the other item functions chests and mobs use, and
  nested tables written out in an entry
- vibrations: what you do makes game events (steps, landings, splashes, eating and drinking, using items, doors and
  trapdoors, buttons, levers and plates, chests and barrels, blocks placed and broken, buckets, arrows and snowballs
  shot and landing, damage, deaths, explosions, lit fuses, armour put on, bells, lightning, and now all the others the
  game has: mounting and dismounting, leads tied and cut, shearing, flapping wings, bounces, mobs eating, drinking and
  rolling up, endermen taking and leaving blocks, cauldrons filling and emptying, crops and berries growing and picked,
  pistons and dispensers working, things placed by spawners, evokers, turtles and frogs, ice and snow melting). A sculk sensor within eight
  blocks takes the nearest one of a tick (at the same distance, the one with the higher frequency): a vibration travels
  to it a block a tick, then it is active for a moment, giving a signal that is stronger the nearer it was and a
  comparator output that says what kind of event it was. A calibrated sensor hears sixteen blocks and, with a signal at
  its back, only that frequency. Wool on every line between them stops a vibration, wool, carpets and the like dampen
  what happens on them, sneaking makes no sound for them, and standing on a sensor sets it off. Amethyst next to an
  active sensor passes its frequency on
- sculk shriekers: a player that sets off a sensor near a shrieker makes it shriek. Those of the deep dark warn you:
  each warning (one every ten seconds at most, the count falling back one every ten minutes) brings an answer from
  the dark and darkness over everything around; the darkness dims the light in slow pulses and closes the view in.
  Blindness now closes in the view as well
- sculk catalysts: a death within eight blocks makes one bloom, and the experience the dying would have dropped
  spreads out as sculk instead: veins and sculk creep over the stone, with sensors and shriekers growing on it
- falls and bounces as in 26.4: slime blocks, beds and the shelf mushroom throw a fall back up by their own bounce
  (sneaking or honey stops it), and a bounce allows for the part of the tick left after the landing, so a slime block
  returns almost all of a fall. Beds and shelf mushrooms take half the fall off, hay and honey four fifths of the
  damage, powder snow all of it (with a thud from four blocks), a stalagmite's tip two and a half blocks more at twice
  the damage. Mobs land the same way (a fox falls five blocks safely, a horse six, at half the damage), with the
  hostile fall sounds for monsters, and a fall of more than three blocks throws up dust of the block landed on. Jump
  boost adds a safe block per level. Dropped items bounce on slime too. Falling into water splashes (louder and
  bigger the faster), and a fast fall into a thin layer of water ends safely. Against the side of a honey block a
  fall slows to a slide. Farmland that is trampled lifts what stands on it onto the dirt
- big dripleaves tip under whatever stands on them (and at once when shot) and come back up five seconds later; a
  redstone signal holds them level. Projectiles ring bells, chime amethyst, and when burning light campfires and
  candles; a fast trident breaks pointed dripstone. A water splash potion puts out fire, candles and campfires
  where it lands, and water poured on a lit campfire puts it out
- frost walker freezes the water around your feet into frosted ice that melts away again (from its edges, and only
  where it is light) and keeps magma and campfires from burning you; soul speed makes you fast on soul sand and soul
  soil (no slowing there), with its souls and sounds, and wears the boots now and then. Cactus destroys dropped
  items; a glass bottle takes the dragon's breath; buckets scoop up powder snow (dispensers set it down again)
- the warden: the fourth warning brings one up out of the ground near the shrieker (it cannot be hurt while it comes
  up or digs). It is blind and goes by vibrations and smell: each sound or touch makes it angrier with whoever made
  it, and it goes to see where the sound came from or sniffs out what is near. Arrows give the shooter away once
  two land within five seconds. Angry enough, it roars and hunts that one down: a blow of thirty that knocks a
  shield down for five seconds, and when it cannot reach, a sonic boom through any wall that throws you far.
  Darkness pulses out from it, its heart beats faster the angrier it is, and after a minute with nothing to do it
  digs back down (a named one stays). It drops a sculk catalyst

## Mods

Not in the game: JavaScript mods. The **Mods** button on the title screen (beside Realms, and in the pause menu once
there is one) adds `.js` files, switches them on and off and shows their errors. A mod hooks events (ticks, blocks
broken and placed, chat, deaths, keys), adds chat commands, draws on the HUD, and reads and changes the world.
The files stay in the browser's own storage. `MODDING.md` has the reference, and `examples/mods` has five to try.

## Multiplayer

**Multiplayer** on the title screen joins real Java Edition 26.4 servers (protocol 778). A browser cannot open a game
connection itself, so the dev server (`npm run dev`, or `npm run preview` after a build) carries the connection over a
WebSocket at `/mcbridge` to the server you name; that is all the bridge does. The server list, direct connection,
adding, editing and pinging servers work as in the game; the name you play as is set on the list screen.

Only servers in offline mode can be joined for now (`online-mode=false` in `server.properties`): signing in with a
Microsoft account needs Mojang's session servers, which the port does not talk to. Chat goes unsigned, which such
servers accept.

What works on a server:

- the world: chunks with their block entities (signs, banners, heads, campfires), block changes, time, weather, the
  world border, biomes
- moving, flying, sprinting and sneaking; breaking (with the server's say on what breaks) and placing blocks; using
  items with either hand (a bow draws, food is eaten, a shield goes up at once, as the game's client shows them, the
  server finishing them); picking blocks and entities
- the server's entities, each drawn as the port's own kind of thing: mobs (with their variants, colours, ages,
  poses, equipment, hurt and death), other players (in their own skins when the server gives their profiles one,
  thin arms and old 64x32 skins included, else the default skin of their id; with their capes, which lift as they
  move and show on their elytras; with their names and the parrots on their shoulders, as on yours), mannequins (in
  the skin and cape their profile's textures name, and what the profile puts over them), dropped
  items and orbs (which fall and slide here between the server's word), arrows, thrown items, fireballs, rockets,
  primed TNT, falling blocks, boats, minecarts, paintings, item frames, displays, end crystals and lightning;
  attacking and using them
- riding: boats (you row, the server is told where the boat went), horses, donkeys, mules, camels, pigs, striders,
  happy ghasts and nautiluses (steered and jumped here, as in the game), minecarts and anything else (carried where
  the server moves it); a mount's inventory
- the inventory and containers: chests and barrels of every size, shulker boxes, dispensers and droppers, hoppers,
  furnaces, smokers and blast furnaces, brewing stands, crafting tables and crafters, anvils (renaming too),
  enchanting tables, grindstones, smithing tables, stonecutters, looms, cartography tables, beacons, lecterns and
  trading. Each click shows at once what the game's client would show (the server works out crafting, smithing
  and cartography results) and goes to the server, whose answer is what stays. The creative inventory tells the
  server what changed
- health, hunger, experience, effects (their icons and what they do to movement), attribute bases, cooldowns,
  death and respawning
- sounds, particles, level events (doors, dispensers, breaking blocks, splashes), explosions, chest lids, bells,
  the cracks other players dig, boss bars, titles, the action bar, chat and commands
- the player list (hold Tab: the header and footer, names with their teams, spectators, pings, the list objective
  in numbers or hearts), the scoreboard (the sidebar, team colours on names and the objective below them), teams
  and their name tag rules, maps (held and in frames), leads, signs and books being edited (and books the server
  opens), dialogs, the server's post effects, the camera of a spectator seeing through a mob, the tick rate
  (frozen and stepped worlds), biomes the server changes, the operator level (F3 + F4 and the rest that needs it),
  the totem's animation and items breaking
- the server's commands: the suggestions, the usage and the colours of what is typed come from its command tree, and
  the arguments whose suggestions are the server's are asked of it; commands from clicks in chat and books go to it
- advancements (the screen with the server's tabs, and the toasts) and statistics (asked of the server when the
  screen opens)
- the server's resource packs: the game asks first (with the server's message; a required pack that is turned down
  ends the connection), then fetches the pack through the bridge (with a toast for the progress), checks its SHA-1,
  lays it over your own packs and loads the resources again; the server hears each step. The server's entry on the
  list remembers the answer (Edit: Server Resource Packs, Enabled, Disabled or Prompt), and the packs go when you leave
- your own skin and cape, when the server gives your profile them (as on servers with a skin plugin), on your body
  and your arm; the cape trails and swings as you walk, and shows on your elytra
- your settings as the server knows them: the parts of your skin you show (Skin Customization), your main hand,
  language, view distance and chat settings, sent again whenever you change them
- the recipe book as the server keeps it: the recipes you know (grouped and sorted as the game's client has them),
  new ones shown and told of with a toast, the book's settings, and a click on a recipe asking the server to fill the
  grid (with the ghost of the recipe when the items are not there)
- pistons: the server's block event starts the move here too, so pushed and pulled blocks slide as in the game; a
  falling block that lands stays drawn until its chunk's new mesh has it
- the locator bar: the server's waypoints (players and other things that transmit), with their colours and styles
- breaking, placing and using blocks as the game's client predicts them: what you break goes at once, a block you put
  down is there at once (with its sound, the stack one less), doors, trapdoors, fence gates, buttons, comparators
  and repeaters work at once (with their sounds); each comes back if the server says no (the acknowledgement of each
  action); digging tells the server when you turn to another face
- the server's links (its website, rules, bug tracker...): Server Links... on the pause menu; the toast that chat
  cannot be verified (there is no account to verify it with), as the game shows it
- Social Interactions (P, or the player reporting button of the pause menu): the players of the server and those
  seen since you joined, with their faces, and a button that hides a player's chat messages (or shows them again);
  reporting and blocking need a Microsoft account, so they are off
- chat: Tab suggests the names of the players online and the words the server adds
- `/transfer`: a server that sends you to another connects you there, with the cookies servers stored
- proxies (Velocity, BungeeCord): when one moves you to another server, the game configures itself again on the same
  connection ("Reconfiguring..."), keeps the chat and the server's resource packs, and opens the next world

Skins and resource packs come through the dev or preview server (`/mcbridge/fetch`), which only answers the game's own
page on this computer, only fetches skins from Mojang's texture hosts and only looks up profiles at Mojang's profile
services. A mannequin or a player head whose profile is just a name or an id (`/summon mannequin ~ ~ ~ {profile:"Notch"}`,
`/give @s player_head[profile={name:"Notch"}]`) is drawn in that player's skin once it has been looked up there, as
`/fetchprofile` looks players up; served as plain files, without that server, the default skins stay.

## Not there yet

- a data pack's dimension taller than -64 to 320 (it is cut to that), and the travel between a pack's dimensions other
  than by commands and the game's own portals
- a resource pack's core shaders other than the terrain's (those of entities, items, particles, text, the sky, the
  clouds and the interface): the port draws those its own way
- the parts of multiplayer listed above, and online-mode servers

## Layout

- `src/gen`: world generation. `src/gen/wasm/noise.c` holds the noise loops once more, in C: the workers run them
  as WebAssembly (about three times as fast, the same results bit for bit; `test/t_wasm.ts` checks that). The
  compiled module is part of the source (`noise.wasm.ts`), so nothing extra is needed to run the game;
  `node tools/build-wasm.mjs` rebuilds it after a change (needs clang with the wasm32 target). Add `?nowasm` to
  the address to run the TypeScript loops instead
- `src/sim`: block updates, scheduled and random ticks, fluids, falling blocks, redstone
- `src/game`: survival rules, combat, inventory, menus, recipes, loot, item entities, arrows and primed TNT,
  block entities, item use
- `src/game/mobs`: mob physics, path finding, navigation, goals, animals and monsters, spawning, explosions
- `src/shared`: block registry, models, mesher (used by workers and the main thread)
- `src/engine`: world, renderer, player, game loop, key bindings and input, entity models and block entity
  renderers
- `src/ui`: GUI screens and HUD
- `src/mods`: the JavaScript mod loader and the `api` the mods get (`MODDING.md`)
- `src/net`: multiplayer: the protocol (frames, compression, the packet ids of 26.4), logging in and the
  configuration phase, and the play session: the world, entities, containers and effects a server sends.
  `tools/mcbridge.mjs` is the WebSocket bridge the dev server runs
- `tools`: setup scripts. `tools/java/McwebDump.java` and `tools/java/ModelDump.java` are the two small Java
  programs that read block data out of your server jar and model geometry out of your client jar (compiled
  classes included); `tools/java/NetDump.java` reads the network ids multiplayer needs (the registries' order,
  each entity's synced data, each kind of entity's size)
