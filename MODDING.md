# Modding the web port

Mods are plain JavaScript files. You add them from the **Mods** button on the title screen (next to Realms), or from
the pause menu once you have at least one. Pick `.js` files with **Add Mod File...**, or drop them on the window while
the Mods screen is open.

The files are kept in the browser's own storage (IndexedDB, `mcweb-mods`), on your machine only. Nothing is uploaded.

**A mod runs inside the page with full access to it.** Only add mods you wrote yourself or trust.

## The shape of a mod

A mod file is the body of a function that gets one argument, `api`. Top-level code runs once, when the mod starts:
at game start, when you add it, when you enable it, and on **Reload Mods**. If the first line is a `//` comment, the
Mods screen shows it as the mod's description.

```js
// Says hello when you join a world
api.on('worldLoad', () => api.chat('§aHello from ' + api.mod.name));
```

If a mod throws while starting, the Mods screen shows the error and the mod does not run. If one of its handlers
throws, the error is shown on the Mods screen and logged to the browser console. After 20 errors the mod is stopped
for the session.

## Events

`api.on(event, handler)` returns a function that removes the handler. `api.off(event, handler)` removes it too.

Every handler gets one object. Events marked *cancelable* can be stopped with `ev.cancel()`.

| Event | Fields | Notes |
|---|---|---|
| `tick` | `gameTime` | 20 times a second while a world runs (not while paused) |
| `worldLoad` | `dimension` | once the player is in a world (also sent to a mod added while you are in one) |
| `worldUnload` | `dimension` | when you leave the world |
| `blockBreak` | `x, y, z, block, creative` | *cancelable*: the block stays |
| `blockPlace` | `x, y, z, block, item` | after the block is placed |
| `chat` | `message` | a chat line you send (not commands); *cancelable*: it is not sent |
| `entityDeath` | `type, x, y, z, uuid, name, byPlayer, damage` | any mob dying; `name` is its custom name or `null`, `byPlayer` whether you hurt it in its last 5 seconds, `damage` the damage type that killed it |
| `playerDeath` | `message, x, y, z` | you died |
| `key` | `key, code` | a key pressed while playing (no screen open) |

`api.onDisable(fn)` runs `fn` when the mod is disabled, removed or reloaded.

## Commands

```js
api.commands.register('hello', (args, rest) => {
  return 'Hello, ' + (rest || 'world');   // a returned string goes to the chat
}, { description: '/hello [name]: says hello' });
```

Mod commands are typed in the chat like any other (`/hello Steve`). The chat's suggestions include them, and the
description is shown while you type. A mod command with the same name as a game command takes its place.
`args` is the rest of the line split on spaces; `rest` is the rest of the line as one string.

## Reference

### General

- `api.version`: the API version (1).
- `api.mod.id`, `api.mod.name`: this mod's id and file name.
- `api.chat(text)`: a line in the chat. Formatting codes with `§` work (`§a` green, `§l` bold, and so on).
- `api.run(command, { silent }?)`: runs a game command as the player (with or without the slash) with full permission,
  even in a world without cheats, for example `api.run('time set day')`. With `{ silent: true }` its messages stay out of the chat.
- `api.title(text, subtitle?)`: shows a title (and subtitle).
- `api.actionbar(text)`: shows text above the hotbar.
- `api.sound(id, volume?, pitch?, [x, y, z]?)`: plays a sound event, for example `api.sound('entity.experience_orb.pickup')`.
- `api.log(...)`: logs to the browser console with the mod's name.

### World

- `api.world.dimension`: `'minecraft:overworld'`, `'minecraft:the_nether'`, `'minecraft:the_end'`, or the id of a data pack's own dimension.
- `api.world.time`: the day time (0 to 24000 is one day), `api.world.gameTime`: ticks since the world was made.
- `api.world.getBlock(x, y, z)`: the block id there, like `'minecraft:stone'`.
- `api.world.getState(x, y, z)`: the block with its properties, like `'minecraft:oak_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]'`.
- `api.world.setBlock(x, y, z, block)`: places a block (`'stone'`, `'minecraft:oak_log[axis=x]'`). Returns true if it changed.
- `api.world.isLoaded(x, z)`: whether that column's chunk is loaded.
- `api.world.light(x, y, z)`: `{ block, sky }`, each 0 to 15.
- `api.world.biome(x, y, z)`: the biome id there.

### Player

- `api.player.x`, `.y`, `.z`, `.yaw`, `.pitch`, `.health`, `.food`, `.gamemode`, `.dead`, `.onGround`, `.sneaking`.
- `api.player.teleport(x, y, z)`.
- `api.player.give(id, count?)`: adds items to the inventory (dropped if full).
- `api.player.heldItem()`: `{ id, count, name?, damage? }` or `null`.
- `api.player.inventory()`: 41 slots like `heldItem()` (0 to 8 the hotbar, 36 to 39 the armour, 40 the off hand).
- `api.player.heal(amount)`.

### Entities

- `api.entities.list(type?)`: the mobs in loaded chunks: `{ type, x, y, z, health, uuid, name }` (`name` is the custom name or `null`).
- `api.entities.summon(type, x, y, z, snbt?)`: summons like `/summon`, for example `api.entities.summon('zombie', x, y, z, '{IsBaby:1b}')`.

### HUD

`api.hud.add(fn)` draws every frame over the game's HUD (hidden with F1). It returns a function that removes it.
`fn` gets a `hud` object, in GUI pixels (the screen divided by the GUI scale):

- `hud.width`, `hud.height`
- `hud.text(text, x, y, color?, shadow?)`: color is `0xRRGGBB`, shadow defaults to true.
- `hud.centered(text, x, y, color?)`
- `hud.rect(x, y, w, h, argb)`: color is `0xAARRGGBB`.
- `hud.textWidth(text)`

### Storage

Values kept between sessions for this mod (anything JSON can hold), in the browser's local storage:

- `api.storage.get(key)`, `api.storage.set(key, value)`, `api.storage.remove(key)`.

## Examples

The `examples/mods` folder has these, ready to add:

- `coords-hud.js`: your coordinates, facing and biome in a corner.
- `homes.js`: `/sethome`, `/home`, `/delhome` and `/homes`, kept between sessions.
- `protect-blocks.js`: some blocks cannot be broken in survival (`/protect add <block>`).
- `kill-counter.js`: counts the mobs you kill and shows the count, with `/kills`.
- `night-vision-key.js`: the N key toggles night vision.
