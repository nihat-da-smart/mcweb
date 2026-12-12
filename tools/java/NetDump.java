// Dumps what the multiplayer client needs to read a server's packets into a JSON file: the network ids of the game's
// built-in registries (their order), the entity data serializers in order, and for each kind of entity its entity data
// (index, field name, serializer, the class that defines it), read from the classes named in entity_classes.tsv.
// Compiled against the server jar; run by tools/setup.mjs. Contains no game code or assets.
import java.io.*;
import java.lang.reflect.*;
import java.nio.file.*;
import java.util.*;
import net.minecraft.SharedConstants;
import net.minecraft.core.Registry;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.syncher.EntityDataAccessor;
import net.minecraft.network.syncher.EntityDataSerializer;
import net.minecraft.network.syncher.EntityDataSerializers;
import net.minecraft.server.Bootstrap;

public class NetDump {
  static String q(String s) { return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""; }
  static Class<?> load(String name) throws Exception {
    String n = name;
    for (int i = 0; i < 4; i++) {
      try { return Class.forName(n); } catch (ClassNotFoundException e) { int k = n.lastIndexOf('.'); if (k < 0) throw e; n = n.substring(0, k) + "$" + n.substring(k + 1); }
    }
    throw new ClassNotFoundException(name);
  }
  @SuppressWarnings("unchecked")
  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    StringBuilder sb = new StringBuilder("{\"registries\":{");
    boolean first = true;
    for (Registry<?> reg0 : BuiltInRegistries.REGISTRY) {
      Registry<Object> reg = (Registry<Object>) reg0;
      if (!first) sb.append(','); first = false;
      sb.append(q(reg.key().identifier().getPath())).append(":[");
      for (int i = 0; i < reg.size(); i++) {
        Object o = reg.byId(i);
        if (i > 0) sb.append(',');
        sb.append(q(o == null ? "" : reg.getKey(o).getPath()));
      }
      sb.append(']');
    }
    sb.append("},\"serializers\":[");
    List<String> sers = new ArrayList<>();
    for (Field f : EntityDataSerializers.class.getDeclaredFields()) {
      if (!Modifier.isStatic(f.getModifiers()) || !EntityDataSerializer.class.isAssignableFrom(f.getType())) continue;
      f.setAccessible(true);
      int id = EntityDataSerializers.getSerializedId((EntityDataSerializer<?>) f.get(null));
      if (id < 0) continue;
      while (sers.size() <= id) sers.add("");
      sers.set(id, f.getName().toLowerCase(Locale.ROOT));
    }
    for (int i = 0; i < sers.size(); i++) { if (i > 0) sb.append(','); sb.append(q(sers.get(i))); }
    sb.append("],\"entityData\":{");
    first = true;
    for (String line : Files.readAllLines(Paths.get(args[0]))) {
      if (line.isBlank()) continue;
      String[] p = line.split("\t");
      Class<?> c;
      try { c = load(p[1]); } catch (Exception e) { System.err.println("no class for " + p[0]); continue; }
      TreeMap<Integer, String> fields = new TreeMap<>();
      for (Class<?> k = c; k != null && k != Object.class; k = k.getSuperclass()) {
        for (Field f : k.getDeclaredFields()) {
          if (!Modifier.isStatic(f.getModifiers()) || f.getType() != EntityDataAccessor.class) continue;
          f.setAccessible(true);
          EntityDataAccessor<?> a = (EntityDataAccessor<?>) f.get(null);
          fields.put(a.id(), "[" + a.id() + "," + q(f.getName()) + "," + EntityDataSerializers.getSerializedId(a.serializer()) + "," + q(k.getSimpleName()) + "]");
        }
      }
      if (!first) sb.append(','); first = false;
      sb.append(q(p[0])).append(":[").append(String.join(",", fields.values())).append(']');
    }
    sb.append("},\"entityTypes\":{");
    // each kind of entity: its size, eye height, how often and how far it is sent, whether its speed is sent, whether fire hurts it
    first = true;
    for (net.minecraft.world.entity.EntityType<?> t : BuiltInRegistries.ENTITY_TYPE) {
      if (!first) sb.append(','); first = false;
      net.minecraft.world.entity.EntityDimensions d = t.getDimensions();
      sb.append(q(BuiltInRegistries.ENTITY_TYPE.getKey(t).getPath())).append(":[").append(d.width()).append(',').append(d.height()).append(',').append(d.eyeHeight())
        .append(',').append(t.updateInterval()).append(',').append(t.clientTrackingRange()).append(',').append(t.trackDeltas()).append(',').append(t.fireImmune())
        .append(',').append(q(t.getCategory().getName())).append(']');
    }
    sb.append("}}");
    try (Writer w = new OutputStreamWriter(new FileOutputStream(args[1]), "UTF-8")) { w.write(sb.toString()); }
  }
}
