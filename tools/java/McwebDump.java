// Dumps per-block-state data (flags, light, fluid, shapes) from the game into a JSON file.
// Compiled against the server jar; run by tools/setup.mjs. Contains no game code or assets.
import java.io.*;
import java.lang.reflect.Method;
import java.util.*;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.Bootstrap;
import net.minecraft.tags.FluidTags;
import net.minecraft.world.level.EmptyBlockGetter;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.SupportType;
import net.minecraft.world.level.block.state.BlockBehaviour;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.material.FluidState;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;
import net.minecraft.world.phys.shapes.VoxelShape;

public class McwebDump {
  static final Map<String, Integer> shapeIds = new LinkedHashMap<>();
  static int shapeId(VoxelShape s, Vec3 off) {
    StringBuilder sb = new StringBuilder("[");
    boolean first = true;
    for (AABB b : s.toAabbs()) {
      if (!first) sb.append(',');
      first = false;
      sb.append('[').append(r(b.minX - off.x)).append(',').append(r(b.minY - off.y)).append(',').append(r(b.minZ - off.z)).append(',')
        .append(r(b.maxX - off.x)).append(',').append(r(b.maxY - off.y)).append(',').append(r(b.maxZ - off.z)).append(']');
    }
    sb.append(']');
    String k = sb.toString();
    Integer id = shapeIds.get(k);
    if (id == null) { id = shapeIds.size(); shapeIds.put(k, id); }
    return id;
  }
  static final LinkedHashMap<String, Integer> soundIds = new LinkedHashMap<>();
  // block sound sets are data (data/<ns>/block_sound_set/<path>.json in the jar): [volume, pitch, break, step, place, hit, fall]
  static final Map<String, String> soundSetRows = new HashMap<>();
  static String soundSetRow(Optional<net.minecraft.resources.ResourceKey<net.minecraft.world.level.block.sounds.BlockSoundSet>> key) {
    if (key.isEmpty()) return "[1.0,1.0,\"\",\"\",\"\",\"\",\"\"]";
    net.minecraft.resources.Identifier id = key.get().identifier();
    return soundSetRows.computeIfAbsent(id.toString(), k -> {
      String res = "/data/" + id.getNamespace() + "/block_sound_set/" + id.getPath() + ".json";
      try (InputStream in = McwebDump.class.getResourceAsStream(res)) {
        if (in == null) throw new IllegalStateException("no " + res);
        com.google.gson.JsonObject o = com.google.gson.JsonParser.parseReader(new InputStreamReader(in, "UTF-8")).getAsJsonObject();
        StringBuilder sb = new StringBuilder("[");
        sb.append(o.has("volume") ? o.get("volume").getAsFloat() : 1.0F).append(',').append(o.has("pitch") ? o.get("pitch").getAsFloat() : 1.0F);
        for (String f : new String[]{"break_sound", "step_sound", "place_sound", "hit_sound", "fall_sound"}) {
          String name = "";
          if (o.has(f)) {
            com.google.gson.JsonElement e = o.get(f);
            name = e.isJsonPrimitive() ? e.getAsString() : e.getAsJsonObject().get("sound_id").getAsString();
            if (name.startsWith("minecraft:")) name = name.substring(10);
          }
          sb.append(",\"").append(name).append('"');
        }
        return sb.append(']').toString();
      } catch (IOException ex) { throw new UncheckedIOException(ex); }
    });
  }
  static int soundId(BlockState s) {
    String k = soundSetRow(s.getSounds());
    Integer id = soundIds.get(k);
    if (id == null) { id = soundIds.size(); soundIds.put(k, id); }
    return id;
  }
  static int soundId(Block b) { return soundId(b.defaultBlockState()); }
  /** class names from the block's class up to (excluding) Block, joined by '/' */
  static String classChain(Block b) {
    StringBuilder sb = new StringBuilder();
    for (Class<?> c = b.getClass(); c != null && c != Block.class && c != BlockBehaviour.class && c != Object.class; c = c.getSuperclass()) {
      String n = c.getSimpleName(); if (n.isEmpty()) continue;
      if (sb.length() > 0) sb.append('/'); sb.append(n);
    }
    return sb.toString();
  }
  static String r(double v) { double x = Math.round(v * 16.0 * 4096.0) / 4096.0; return x == Math.rint(x) ? Long.toString((long) x) : Double.toString(x); }

  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    EmptyBlockGetter g = EmptyBlockGetter.INSTANCE;
    BlockPos p = BlockPos.ZERO;
    Direction[] dirs = Direction.values();
    shapeId(net.minecraft.world.phys.shapes.Shapes.empty(), Vec3.ZERO); // 0 = empty
    shapeId(net.minecraft.world.phys.shapes.Shapes.block(), Vec3.ZERO); // 1 = full cube
    StringBuilder soundStates = new StringBuilder();
    StringBuilder flags = new StringBuilder(), light = new StringBuilder(), fluid = new StringBuilder(), col = new StringBuilder(), out = new StringBuilder(), occ = new StringBuilder(),
      sup = new StringBuilder(), faces = new StringBuilder(), sturdy = new StringBuilder(), speed = new StringBuilder(), color = new StringBuilder(), push = new StringBuilder();
    int n = 0;
    for (BlockState s : Block.BLOCK_STATE_REGISTRY) {
      if (Block.getId(s) != n) throw new IllegalStateException("state id order");
      if (n > 0) for (StringBuilder b : new StringBuilder[]{flags, light, fluid, col, out, occ, sup, faces, sturdy, speed, color, push}) b.append(',');
      int f = 0;
      if (s.isAir()) f |= 1;
      if (s.canOcclude()) f |= 2;
      if (s.isSolidRender()) f |= 4;
      if (s.isSolid()) f |= 8;
      if (s.liquid()) f |= 16;
      if (s.canBeReplaced()) f |= 32;
      if (s.requiresCorrectToolForDrops()) f |= 64;
      if (s.isRandomlyTicking()) f |= 128;
      if (s.hasBlockEntity()) f |= 256;
      if (s.ignitedByLava()) f |= 512;
      if (s.propagatesSkylightDown()) f |= 1024;
      if (s.useShapeForLightOcclusion()) f |= 2048;
      try { if (s.isSuffocating(g, p)) f |= 4096; } catch (Throwable t) {}
      try { if (s.isCollisionShapeFullBlock(g, p)) f |= 8192; } catch (Throwable t) {}
      try { if (s.isRedstoneConductor(g, p)) f |= 16384; } catch (Throwable t) {}
      if (s.isSignalSource()) f |= 32768;
      if (s.hasOffsetFunction()) f |= 65536;
      if (s.emissiveRendering()) f |= 131072;
      if (s.getRenderShape() == net.minecraft.world.level.block.RenderShape.INVISIBLE) f |= 262144;
      if (s.isLightPermeable()) f |= 524288;
      for (int d = 0; d < 6; d++) { try { if (s.skipRendering(s, dirs[d])) f |= 1 << (20 + d); } catch (Throwable t) {} }
      try { if (s.getShadeBrightness(g, p) < 1.0F) f |= 1 << 26; } catch (Throwable t) {}
      try { if (s.isPathfindable(net.minecraft.world.level.pathfinder.PathComputationType.LAND)) f |= 1 << 27; } catch (Throwable t) {}
      try { if (s.isValidSpawn(g, p, net.minecraft.world.entity.EntityTypes.ZOMBIE)) f |= 1 << 28; } catch (Throwable t) {}
      try { if (s.isPathfindable(net.minecraft.world.level.pathfinder.PathComputationType.WATER)) f |= 1 << 29; } catch (Throwable t) {}
      if (!s.shouldSpawnTerrainParticles()) f |= 1 << 30;
      flags.append(f);
      light.append(s.getLightEmission() | (s.getLightDampening() << 4));
      FluidState fs = s.getFluidState();
      int fl = 0;
      if (!fs.isEmpty()) {
        fl = fs.is(net.minecraft.world.level.material.Fluids.LAVA) ? 2 : 1;
        if (fs.isSource()) fl |= 4;
        if (fs.isFalling()) fl |= 8;
        fl |= fs.getAmount() << 4;
      }
      fluid.append(fl);
      Vec3 off = Vec3.ZERO;
      try { if (s.hasOffsetFunction()) off = s.getOffset(p); } catch (Throwable t) {}
      int c = 0, o = 0, oc = 0, su = 0;
      try { c = shapeId(s.getCollisionShape(g, p), off); } catch (Throwable t) {}
      try { o = shapeId(s.getShape(g, p), off); } catch (Throwable t) {}
      try { oc = shapeId(s.getOcclusionShape(), Vec3.ZERO); } catch (Throwable t) {}
      try { su = shapeId(s.getBlockSupportShape(g, p), Vec3.ZERO); } catch (Throwable t) {}
      col.append(c); out.append(o); occ.append(oc); sup.append(su);
      faces.append('[');
      for (int d = 0; d < 6; d++) { int fi = 0; try { fi = shapeId(s.getFaceOcclusionShape(dirs[d]), Vec3.ZERO); } catch (Throwable t) {} if (d > 0) faces.append(','); faces.append(fi); }
      faces.append(']');
      int st = 0;
      SupportType[] types = SupportType.values();
      for (int ti = 0; ti < types.length; ti++) for (int d = 0; d < 6; d++) { try { if (s.isFaceSturdy(g, p, dirs[d], types[ti])) st |= 1 << (ti * 6 + d); } catch (Throwable t) {} }
      sturdy.append(st);
      float ds = 0; try { ds = s.getDestroySpeed(g, p); } catch (Throwable t) {}
      speed.append(ds == Math.rint(ds) ? Integer.toString((int) ds) : Float.toString(ds));
      int mc = 0; try { mc = s.getMapColor(g, p).col; } catch (Throwable t) {}
      color.append(mc);
      push.append(s.getPistonPushReaction().ordinal());
      if (!s.getSounds().equals(s.getBlock().defaultBlockState().getSounds())) { if (soundStates.length() > 0) soundStates.append(','); soundStates.append(n).append(',').append(soundId(s)); }
      n++;
    }
    // per block data
    StringBuilder blocks = new StringBuilder();
    Method mh = BlockBehaviour.class.getDeclaredMethod("getMaxHorizontalOffset"); mh.setAccessible(true);
    Method mv = BlockBehaviour.class.getDeclaredMethod("getMaxVerticalOffset"); mv.setAccessible(true);
    boolean firstB = true;
    for (Block b : BuiltInRegistries.BLOCK) {
      if (!firstB) blocks.append(',');
      firstB = false;
      BlockState d = b.defaultBlockState();
      int offType = 0;
      if (d.hasOffsetFunction()) { offType = 1; for (int i = 0; i < 40; i++) if (d.getOffset(new BlockPos(i * 7, 0, i * 13)).y != 0) offType = 2; }
      String item = BuiltInRegistries.ITEM.getKey(b.asItem()).getPath();
      blocks.append("[\"").append(BuiltInRegistries.BLOCK.getKey(b).getPath()).append("\",").append(b.getExplosionResistance()).append(',').append(b.getFriction()).append(',')
        .append(b.getSpeedFactor()).append(',').append(b.getJumpFactor()).append(',').append(offType).append(',').append(mh.invoke(b)).append(',').append(mv.invoke(b)).append(",\"").append(item).append("\",\"").append(classChain(b)).append("\",").append(soundId(b)).append(']');
    }
    // constructor data of blocks that is not visible in their states: block set types (door, trapdoor, button and plate sounds,
    // whether hands can open them), fence gate sounds, button press time, note block instrument
    StringBuilder extras = new StringBuilder();
    for (Block b : BuiltInRegistries.BLOCK) {
      StringBuilder e = new StringBuilder();
      for (Class<?> c = b.getClass(); c != null && c != Block.class && c != BlockBehaviour.class && c != Object.class; c = c.getSuperclass()) {
        for (java.lang.reflect.Field f : c.getDeclaredFields()) {
          if (java.lang.reflect.Modifier.isStatic(f.getModifiers())) continue;
          try {
            f.setAccessible(true);
            Object v = f.get(b);
            if (v instanceof net.minecraft.world.level.block.state.properties.BlockSetType t) {
              extra(e, "set", q(t.blockSoundSet().identifier().getPath())); extra(e, "hand", String.valueOf(t.canOpenByHand())); extra(e, "wind", String.valueOf(t.canOpenByWindCharge()));
              extra(e, "doorClose", snd(t.doorClose())); extra(e, "doorOpen", snd(t.doorOpen())); extra(e, "trapdoorClose", snd(t.trapdoorClose())); extra(e, "trapdoorOpen", snd(t.trapdoorOpen()));
              extra(e, "plateOff", snd(t.pressurePlateClickOff())); extra(e, "plateOn", snd(t.pressurePlateClickOn())); extra(e, "buttonOff", snd(t.buttonClickOff())); extra(e, "buttonOn", snd(t.buttonClickOn()));
              extra(e, "plate", q(t.pressurePlateSensitivity().name().toLowerCase()));
            } else if (v instanceof net.minecraft.world.level.block.state.properties.WoodType w) {
              extra(e, "gateClose", snd(w.fenceGateClose())); extra(e, "gateOpen", snd(w.fenceGateOpen()));
            } else if (v instanceof net.minecraft.sounds.SoundEvent se) extra(e, f.getName(), snd(se));
            else if (v instanceof Integer i && f.getName().equals("ticksToStayPressed")) extra(e, "ticks", String.valueOf(i));
          } catch (Throwable t) { /* field not readable: skip */ }
        }
      }
      // the loot table when it is not the block's own (wall torches drop like torches), or none at all
      java.util.Optional<net.minecraft.resources.ResourceKey<net.minecraft.world.level.storage.loot.LootTable>> lt = b.getLootTable();
      String own = "blocks/" + BuiltInRegistries.BLOCK.getKey(b).getPath();
      if (lt.isEmpty()) extra(e, "noLoot", "true");
      else { String path = lt.get().identifier().getPath(); if (!path.equals(own)) extra(e, "loot", q(path.startsWith("blocks/") ? path.substring(7) : path)); }
      // FireBlock.igniteOdds and burnOdds: how readily fire catches on the block and how fast it burns away
      try {
        net.minecraft.world.level.block.Block fire = net.minecraft.world.level.block.Blocks.FIRE;
        java.lang.reflect.Field fi = net.minecraft.world.level.block.FireBlock.class.getDeclaredField("igniteOdds"), fb = net.minecraft.world.level.block.FireBlock.class.getDeclaredField("burnOdds");
        fi.setAccessible(true); fb.setAccessible(true);
        int io = ((it.unimi.dsi.fastutil.objects.Object2IntMap<Block>) fi.get(fire)).getInt(b), bo = ((it.unimi.dsi.fastutil.objects.Object2IntMap<Block>) fb.get(fire)).getInt(b);
        if (io > 0 || bo > 0) extra(e, "fire", "[" + io + "," + bo + "]");
      } catch (Throwable t) { throw new RuntimeException(t); }
      String ins = b.defaultBlockState().instrument().getSerializedName();
      if (!ins.equals("harp")) extra(e, "instrument", q(ins));
      if (e.length() > 0) { if (extras.length() > 0) extras.append(','); extras.append(q(BuiltInRegistries.BLOCK.getKey(b).getPath())).append(":{").append(e).append('}'); }
    }
    // BlockState.rotate and BlockState.mirror for every state that they change (structure pieces and templates turn and
    // mirror their blocks with them): id, then the three rotations and the two mirrors as differences from the id
    StringBuilder transform = new StringBuilder();
    for (BlockState s : Block.BLOCK_STATE_REGISTRY) {
      int id = Block.getId(s), r1 = id, r2 = id, r3 = id, lr = id, fb = id;
      try {
        r1 = Block.getId(s.rotate(net.minecraft.world.level.block.Rotation.CLOCKWISE_90));
        r2 = Block.getId(s.rotate(net.minecraft.world.level.block.Rotation.CLOCKWISE_180));
        r3 = Block.getId(s.rotate(net.minecraft.world.level.block.Rotation.COUNTERCLOCKWISE_90));
        lr = Block.getId(s.mirror(net.minecraft.world.level.block.Mirror.LEFT_RIGHT));
        fb = Block.getId(s.mirror(net.minecraft.world.level.block.Mirror.FRONT_BACK));
      } catch (Throwable t) { /* a block that cannot turn: left as it is */ }
      if (r1 == id && r2 == id && r3 == id && lr == id && fb == id) continue;
      if (transform.length() > 0) transform.append(',');
      transform.append(id).append(',').append(r1 - id).append(',').append(r2 - id).append(',').append(r3 - id).append(',').append(lr - id).append(',').append(fb - id);
    }
    StringBuilder shapes = new StringBuilder();
    boolean firstS = true;
    for (String k : shapeIds.keySet()) { if (!firstS) shapes.append(','); firstS = false; shapes.append(k); }
    try (Writer w = new BufferedWriter(new FileWriter(args[0]))) {
      w.write("{\"count\":" + n + ",\"flags\":[" + flags + "],\"light\":[" + light + "],\"fluid\":[" + fluid + "],\"collision\":[" + col + "],\"outline\":[" + out + "],\"occlusion\":[" + occ
        + "],\"support\":[" + sup + "],\"faces\":[" + faces + "],\"sturdy\":[" + sturdy + "],\"destroySpeed\":[" + speed + "],\"mapColor\":[" + color + "],\"push\":[" + push
        + "],\"transform\":[" + transform + "],\"blocks\":[" + blocks + "],\"soundTypes\":[" + String.join(",", soundIds.keySet()) + "],\"soundStates\":[" + soundStates + "],\"extras\":{" + extras + "},\"shapes\":[" + shapes + "]}");
    }
    System.out.println("dumped " + n + " states, " + shapeIds.size() + " shapes");
    if (args.length > 1) dumpFeatureOrder(args[1]);
    if (args.length > 2) dumpItems(args[2]);
    System.exit(0);
  }

  static void extra(StringBuilder e, String k, String v) { if (e.indexOf("\"" + k + "\":") >= 0) return; if (e.length() > 0) e.append(','); e.append('"').append(k).append("\":").append(v); }
  static String snd(net.minecraft.sounds.SoundEvent s) { return q(s.location().getPath()); }
  /** global feature order per decoration step (FeatureSorter), as placed feature ids */
  static void dumpFeatureOrder(String file) throws Exception {
    net.minecraft.core.HolderLookup.Provider reg = net.minecraft.data.registries.VanillaRegistries.createWorldLookup();
    var presets = reg.lookupOrThrow(net.minecraft.core.registries.Registries.MULTI_NOISE_BIOME_SOURCE_PARAMETER_LIST);
    dumpFeatureOrder(file, reg, net.minecraft.world.level.biome.MultiNoiseBiomeSource.createFromPreset(presets.getOrThrow(net.minecraft.world.level.biome.MultiNoiseBiomeSourceParameterLists.OVERWORLD)).possibleBiomes());
    // the other dimensions sort the features of their own biomes (feature_order_the_nether.json, feature_order_the_end.json)
    dumpFeatureOrder(file.replace(".json", "_the_nether.json"), reg, net.minecraft.world.level.biome.MultiNoiseBiomeSource.createFromPreset(presets.getOrThrow(net.minecraft.world.level.biome.MultiNoiseBiomeSourceParameterLists.NETHER)).possibleBiomes());
    dumpFeatureOrder(file.replace(".json", "_the_end.json"), reg, net.minecraft.world.level.biome.TheEndBiomeSource.create(reg.lookupOrThrow(net.minecraft.core.registries.Registries.BIOME)).possibleBiomes());
  }
  static void dumpFeatureOrder(String file, net.minecraft.core.HolderLookup.Provider reg, java.util.Set<net.minecraft.core.Holder<net.minecraft.world.level.biome.Biome>> biomes) throws Exception {
    var steps = net.minecraft.world.level.biome.FeatureSorter.buildFeaturesPerStep(
      List.copyOf(biomes), b -> b.value().getGenerationSettings().features(), true);
    IdentityHashMap<Object, String> names = new IdentityHashMap<>();
    reg.lookupOrThrow(net.minecraft.core.registries.Registries.PLACED_FEATURE).listElements().forEach(h -> names.put(h.value(), h.key().identifier().toString()));
    StringBuilder sb = new StringBuilder("[");
    for (int i = 0; i < steps.size(); i++) {
      if (i > 0) sb.append(',');
      sb.append('[');
      var list = steps.get(i).features();
      for (int k = 0; k < list.size(); k++) { if (k > 0) sb.append(','); sb.append('"').append(names.get(list.get(k))).append('"'); }
      sb.append(']');
    }
    sb.append(']');
    try (Writer w = new BufferedWriter(new FileWriter(file))) { w.write(sb.toString()); }
    System.out.println("dumped feature order for " + steps.size() + " steps");
  }

  static String q(String v) { return '"' + v.replace("\\", "\\\\").replace("\"", "\\\"") + '"'; }
  /** creative tabs (ids, titles, icons, contents), item to block mapping and max stack sizes */
  static void dumpItems(String file) throws Exception {
    net.minecraft.core.HolderLookup.Provider reg = net.minecraft.data.registries.VanillaRegistries.createWorldLookup();
    BuiltInRegistries.DATA_COMPONENT_INITIALIZERS.build(reg).forEach(pc -> pc.apply());
    // tags are normally bound when a datapack loads; bind empty tag sets so tab filters that test tags do not throw
    java.lang.reflect.Method bind = net.minecraft.core.Holder.Reference.class.getDeclaredMethod("bindTags", Collection.class);
    bind.setAccessible(true);
    java.lang.reflect.Field tagsField = net.minecraft.core.Holder.Reference.class.getDeclaredField("tags");
    tagsField.setAccessible(true);
    reg.listRegistryKeys().forEach(key -> reg.lookupOrThrow(key).listElements().forEach(h -> {
      try { if (tagsField.get(h) == null) bind.invoke(h, List.of()); } catch (Exception ex) { throw new RuntimeException(ex); }
    }));
    // registries whose tab entries are selected through tags (goat horns, paintings) are hidden from the tab builder
    net.minecraft.core.HolderLookup.Provider safe = new net.minecraft.core.HolderLookup.Provider() {
      public java.util.stream.Stream<net.minecraft.resources.ResourceKey<? extends net.minecraft.core.Registry<?>>> listRegistryKeys() { return reg.listRegistryKeys(); }
      public <T> Optional<? extends net.minecraft.core.HolderLookup.RegistryLookup<T>> lookup(net.minecraft.resources.ResourceKey<? extends net.minecraft.core.Registry<? extends T>> key) {
        String k = key.identifier().getPath();
        if (k.equals("instrument") || k.equals("painting_variant")) return Optional.empty();
        return reg.lookup(key);
      }
    };
    net.minecraft.world.item.CreativeModeTabs.tryRebuildTabContents(net.minecraft.world.flag.FeatureFlags.DEFAULT_FLAGS, false, safe);
    StringBuilder sb = new StringBuilder("{\"tabs\":[");
    boolean first = true;
    // (in the order the tabs were registered: the registry's entry set has no order of its own)
    for (var tab : BuiltInRegistries.CREATIVE_MODE_TAB) {
      if (tab.getType() != net.minecraft.world.item.CreativeModeTab.Type.CATEGORY) continue;
      if (!first) sb.append(','); first = false;
      sb.append("{\"id\":").append(q(BuiltInRegistries.CREATIVE_MODE_TAB.getKey(tab).getPath())).append(",\"title\":").append(q(tab.getDisplayName().getString()))
        .append(",\"row\":").append(q(tab.row().name().toLowerCase())).append(",\"column\":").append(tab.column())
        .append(",\"icon\":").append(q(BuiltInRegistries.ITEM.getKey(tab.getIconItem().getItem()).getPath())).append(",\"items\":[");
      boolean f2 = true;
      for (var st : tab.getDisplayItems()) { if (!f2) sb.append(','); f2 = false; sb.append(q(BuiltInRegistries.ITEM.getKey(st.getItem()).getPath())); }
      sb.append("]}");
    }
    sb.append("],\"items\":{");
    first = true;
    for (var item : BuiltInRegistries.ITEM) {
      if (!first) sb.append(','); first = false;
      String block = item instanceof net.minecraft.world.item.BlockItem bi ? BuiltInRegistries.BLOCK.getKey(bi.getBlock()).getPath() : null;
      sb.append(q(BuiltInRegistries.ITEM.getKey(item).getPath())).append(":[").append(block == null ? "null" : q(block)).append(',').append(item.getDefaultMaxStackSize())
        .append(',').append(q(new net.minecraft.world.item.ItemStack(item).getHoverName().getString())).append(']');
    }
    sb.append("}}");
    try (Writer w = new BufferedWriter(new FileWriter(file))) { w.write(sb.toString()); }
    System.out.println("dumped creative tabs and items");
  }
}
