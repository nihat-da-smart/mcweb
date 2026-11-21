// Dumps the geometry of every model layer of the client (entities and block entities) as JSON.
// usage: java -cp tools/java:<client jar>:<server libraries> ModelDump <out models.json>
// Layer: { w, h, root }  Part: { p: [x, y, z, xRot, yRot, zRot(, xScale, yScale, zScale)], c: [cube...], k: { name: part } }
// Cube: [texU, texV, x, y, z, width, height, depth, growX, growY, growZ, mirror, texScaleU, texScaleV, faces]
//   (faces: bit per Direction ordinal down, up, north, south, west, east). The cubes are baked by src/engine/geom.ts.
import java.io.Writer;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import net.minecraft.client.model.geom.LayerDefinitions;
import net.minecraft.client.model.geom.ModelLayerLocation;
import net.minecraft.client.model.geom.PartPose;
import net.minecraft.client.model.geom.builders.CubeDefinition;
import net.minecraft.client.model.geom.builders.LayerDefinition;
import net.minecraft.client.model.geom.builders.MeshDefinition;
import net.minecraft.client.model.geom.builders.PartDefinition;
import net.minecraft.core.Direction;

public class ModelDump {
  static Object get(Object o, String name) throws Exception {
    Field f = o.getClass().getDeclaredField(name); f.setAccessible(true); return f.get(o);
  }
  static String num(float v) {
    if (v == (int) v) return Integer.toString((int) v);
    return Float.toString(v);
  }
  static void part(StringBuilder sb, PartDefinition p) throws Exception {
    PartPose pose = (PartPose) get(p, "partPose");
    sb.append("{\"p\":[").append(num(pose.x())).append(',').append(num(pose.y())).append(',').append(num(pose.z())).append(',')
      .append(num(pose.xRot())).append(',').append(num(pose.yRot())).append(',').append(num(pose.zRot()));
    if (pose.xScale() != 1 || pose.yScale() != 1 || pose.zScale() != 1) sb.append(',').append(num(pose.xScale())).append(',').append(num(pose.yScale())).append(',').append(num(pose.zScale()));
    sb.append(']');
    @SuppressWarnings("unchecked") List<CubeDefinition> cubes = (List<CubeDefinition>) get(p, "cubes");
    if (!cubes.isEmpty()) {
      sb.append(",\"c\":[");
      boolean first = true;
      for (CubeDefinition c : cubes) {
        if (!first) sb.append(','); first = false;
        Object tc = get(c, "texCoord"), ts = get(c, "texScale"), grow = get(c, "grow");
        org.joml.Vector3fc o = (org.joml.Vector3fc) get(c, "origin"), d = (org.joml.Vector3fc) get(c, "dimensions");
        @SuppressWarnings("unchecked") Set<Direction> faces = (Set<Direction>) get(c, "visibleFaces");
        int mask = 0; for (Direction dir : faces) mask |= 1 << dir.ordinal();
        float u = (Float) tc.getClass().getMethod("u").invoke(tc), v = (Float) tc.getClass().getMethod("v").invoke(tc);
        float su = (Float) ts.getClass().getMethod("u").invoke(ts), sv = (Float) ts.getClass().getMethod("v").invoke(ts);
        sb.append('[').append(num((int) u)).append(',').append(num((int) v)).append(',').append(num(o.x())).append(',').append(num(o.y())).append(',').append(num(o.z())).append(',')
          .append(num(d.x())).append(',').append(num(d.y())).append(',').append(num(d.z())).append(',')
          .append(num((Float) get(grow, "growX"))).append(',').append(num((Float) get(grow, "growY"))).append(',').append(num((Float) get(grow, "growZ"))).append(',')
          .append(((Boolean) get(c, "mirror")) ? 1 : 0).append(',').append(num(su)).append(',').append(num(sv)).append(',').append(mask).append(']');
      }
      sb.append(']');
    }
    Set<Map.Entry<String, PartDefinition>> kids = p.getChildren();
    if (!kids.isEmpty()) {
      sb.append(",\"k\":{");
      boolean first = true;
      // the order of the map is the order the baked children are drawn in
      for (Map.Entry<String, PartDefinition> e : kids) {
        if (!first) sb.append(','); first = false;
        sb.append('"').append(e.getKey()).append("\":"); part(sb, e.getValue());
      }
      sb.append('}');
    }
    sb.append('}');
  }
  public static void main(String[] args) throws Exception {
    net.minecraft.SharedConstants.tryDetectVersion();
    net.minecraft.server.Bootstrap.bootStrap();
    Map<ModelLayerLocation, LayerDefinition> roots = LayerDefinitions.createRoots();
    TreeMap<String, LayerDefinition> sorted = new TreeMap<>();
    for (Map.Entry<ModelLayerLocation, LayerDefinition> e : roots.entrySet()) sorted.put(e.getKey().toString().replace("minecraft:", ""), e.getValue());
    StringBuilder sb = new StringBuilder("{");
    boolean first = true;
    for (Map.Entry<String, LayerDefinition> e : sorted.entrySet()) {
      LayerDefinition def = e.getValue();
      Object material = get(def, "material");
      MeshDefinition mesh = (MeshDefinition) get(def, "mesh");
      if (!first) sb.append(",\n"); first = false;
      sb.append('"').append(e.getKey()).append("\":{\"w\":").append(get(material, "xTexSize")).append(",\"h\":").append(get(material, "yTexSize")).append(",\"root\":");
      part(sb, mesh.getRoot());
      sb.append('}');
    }
    sb.append("}\n");
    try (Writer w = Files.newBufferedWriter(Paths.get(args[0]), StandardCharsets.UTF_8)) { w.write(sb.toString()); }
    System.out.println("model layers: " + sorted.size());
    System.exit(0);
  }
}
