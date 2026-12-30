// Nothing here yet: Milo on his line, what this place is for, and the one thing to do about it.
import { useState } from "react";
import { View } from "react-native";
import { Btn, Txt } from "./kit";
import { C } from "./look";
import { Milo, Nebula, Sky, type Mood } from "./Milo";
export function Empty({ head, text, act, id, go, mood = "rest" }: { head: string; text: string; act?: string; id?: string; go?: () => void; mood?: Mood }) {
  const [tall, set] = useState(500), drop = act ? Math.max(118, tall * 0.26) : Math.max(60, tall * 0.2);
  return (
    <View style={{ flex: 1 }} onLayout={(e) => set(e.nativeEvent.layout.height)}>
      <Sky drop={drop} />
      <View style={{ position: "absolute", top: -120, left: 0, right: 0 }}><Nebula /></View>
      <View style={{ flex: 1, justifyContent: "flex-end", gap: 8, paddingHorizontal: 34, paddingBottom: drop + 46 * 2.2 + 18 }}><Txt s={27} center accessibilityRole="header">{head}</Txt><Txt s={16} c={C.text2} center>{text}</Txt></View>
      <Milo u={46} mood={mood} style={{ position: "absolute", bottom: drop, alignSelf: "center" }} />
      {act && go && <View style={{ position: "absolute", left: 26, right: 26, bottom: drop - 104 }}><Btn id={id!} label={act} kind="go" wide onPress={go} /></View>}
    </View>
  );
}
