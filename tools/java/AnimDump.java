// Dumps the keyframe animations of the client (net.minecraft.client.animation.definitions) as JSON.
// usage: java -cp tools/java:<client jar>:<server libraries> AnimDump <client jar> <out animations.json>
// { "BatAnimation.BAT_FLYING": { "len": seconds, "loop": bool, "bones": { bone: [[target, [time, preX, preY, preZ, postX, postY, postZ, interp]...]...] } } }
// target: 0 position, 1 rotation, 2 scale (the values are what the game adds to the part: y flipped, radians, scale - 1);
// interp: 0 linear, 1 catmull-rom.
import java.io.Writer;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import net.minecraft.client.animation.AnimationChannel;
import net.minecraft.client.animation.AnimationDefinition;
import net.minecraft.client.animation.Keyframe;

public class AnimDump {
  static String num(float v) { if (v == (int) v) return Integer.toString((int) v); return Float.toString(v); }
  public static void main(String[] args) throws Exception {
    List<String> classes = new ArrayList<>();
    try (ZipFile z = new ZipFile(args[0])) {
      for (Enumeration<? extends ZipEntry> e = z.entries(); e.hasMoreElements();) {
        String n = e.nextElement().getName();
        if (n.startsWith("net/minecraft/client/animation/definitions/") && n.endsWith(".class") && !n.contains("$") && !n.endsWith("package-info.class")) classes.add(n.substring(0, n.length() - 6).replace('/', '.'));
      }
    }
    Collections.sort(classes);
    StringBuilder sb = new StringBuilder("{");
    boolean firstAnim = true;
    for (String cn : classes) {
      Class<?> c = Class.forName(cn);
      for (Field f : c.getDeclaredFields()) {
        if (!Modifier.isStatic(f.getModifiers()) || f.getType() != AnimationDefinition.class) continue;
        f.setAccessible(true);
        AnimationDefinition d = (AnimationDefinition) f.get(null);
        if (!firstAnim) sb.append(','); firstAnim = false;
        sb.append('"').append(c.getSimpleName()).append('.').append(f.getName()).append("\":{\"len\":").append(num(d.lengthInSeconds())).append(",\"loop\":").append(d.looping()).append(",\"bones\":{");
        boolean firstBone = true;
        for (Map.Entry<String, List<AnimationChannel>> b : new TreeMap<>(d.boneAnimations()).entrySet()) {
          if (!firstBone) sb.append(','); firstBone = false;
          sb.append('"').append(b.getKey()).append("\":[");
          boolean firstCh = true;
          for (AnimationChannel ch : b.getValue()) {
            if (!firstCh) sb.append(','); firstCh = false;
            int t = ch.target() == AnimationChannel.Targets.POSITION ? 0 : ch.target() == AnimationChannel.Targets.ROTATION ? 1 : ch.target() == AnimationChannel.Targets.SCALE ? 2 : -1;
            if (t < 0) throw new IllegalStateException("unknown target in " + cn + "." + f.getName());
            sb.append('[').append(t).append(",[");
            boolean firstK = true;
            for (Keyframe k : ch.keyframes()) {
              if (!firstK) sb.append(','); firstK = false;
              int ip = k.interpolation() == AnimationChannel.Interpolations.LINEAR ? 0 : k.interpolation() == AnimationChannel.Interpolations.CATMULLROM ? 1 : -1;
              if (ip < 0) throw new IllegalStateException("unknown interpolation in " + cn + "." + f.getName());
              sb.append('[').append(num(k.timestamp())).append(',').append(num(k.preTarget().x())).append(',').append(num(k.preTarget().y())).append(',').append(num(k.preTarget().z()))
                .append(',').append(num(k.postTarget().x())).append(',').append(num(k.postTarget().y())).append(',').append(num(k.postTarget().z())).append(',').append(ip).append(']');
            }
            sb.append("]]");
          }
          sb.append(']');
        }
        sb.append("}}");
      }
    }
    sb.append('}');
    try (Writer w = Files.newBufferedWriter(Paths.get(args[1]), StandardCharsets.UTF_8)) { w.write(sb.toString()); }
    System.out.println("animations: " + classes.size() + " classes");
  }
}
