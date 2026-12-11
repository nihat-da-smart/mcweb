// Dumps the attributes (default, range, translation key) and the attributes each kind of living entity has, with their
// base values (DefaultAttributes), into a JSON file. Compiled against the server jar; run by tools/setup.mjs. Contains no
// game code or assets.
import java.io.*;
import java.util.*;
import net.minecraft.SharedConstants;
import net.minecraft.core.Holder;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.ai.attributes.Attribute;
import net.minecraft.world.entity.ai.attributes.AttributeSupplier;
import net.minecraft.world.entity.ai.attributes.DefaultAttributes;
import net.minecraft.world.entity.ai.attributes.RangedAttribute;

public class AttrDump {
  static String num(double v) { return Double.isInfinite(v) ? (v > 0 ? "1e308" : "-1e308") : Double.toString(v); }
  @SuppressWarnings("unchecked")
  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    StringBuilder sb = new StringBuilder("{\"attributes\":{");
    List<Holder<Attribute>> all = new ArrayList<>();
    boolean first = true;
    for (Attribute a : BuiltInRegistries.ATTRIBUTE) {
      Holder<Attribute> h = BuiltInRegistries.ATTRIBUTE.wrapAsHolder(a);
      all.add(h);
      String id = BuiltInRegistries.ATTRIBUTE.getKey(a).getPath();
      double min = a instanceof RangedAttribute r ? r.getMinValue() : Double.NEGATIVE_INFINITY, max = a instanceof RangedAttribute r2 ? r2.getMaxValue() : Double.POSITIVE_INFINITY;
      if (!first) sb.append(','); first = false;
      sb.append('"').append(id).append("\":{\"default\":").append(num(a.getDefaultValue())).append(",\"min\":").append(num(min)).append(",\"max\":").append(num(max))
        .append(",\"key\":\"").append(a.getDescriptionId()).append("\",\"increase\":\"").append(a.getStyle(true).name().toLowerCase(Locale.ROOT)).append("\",\"decrease\":\"").append(a.getStyle(false).name().toLowerCase(Locale.ROOT)).append("\"}");
    }
    sb.append("},\"entities\":{");
    first = true;
    for (EntityType<?> t : BuiltInRegistries.ENTITY_TYPE) {
      if (!DefaultAttributes.hasSupplier(t)) continue;
      AttributeSupplier s = DefaultAttributes.getSupplier((EntityType<? extends LivingEntity>) t);
      if (!first) sb.append(','); first = false;
      sb.append('"').append(BuiltInRegistries.ENTITY_TYPE.getKey(t).getPath()).append("\":{");
      boolean f2 = true;
      for (Holder<Attribute> h : all) {
        if (!s.hasAttribute(h)) continue;
        if (!f2) sb.append(','); f2 = false;
        sb.append('"').append(h.unwrapKey().get().identifier().getPath()).append("\":").append(num(s.getBaseValue(h)));
      }
      sb.append('}');
    }
    sb.append("}}");
    try (Writer w = new OutputStreamWriter(new FileOutputStream(args[0]), "UTF-8")) { w.write(sb.toString()); }
  }
}
