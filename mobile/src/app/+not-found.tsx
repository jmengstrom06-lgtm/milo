// An address that is no page here: an old link, or one with a letter wrong.
import { View } from "react-native";
import { router } from "expo-router";
import { Btn, Page, Txt } from "@/ui/kit";
import { C } from "@/ui/look";

export default function Nowhere() {
  return (
    <Page id="nowhere" title="This page isn't here">
      <View style={{ gap: 18, paddingTop: 14 }}>
        <Txt s={16.5} lh={25} c={C.text2}>The link may be old. Nothing you have is lost.</Txt>
        <Btn id="nowhere-home" label="Go Home" kind="go" onPress={() => router.replace("/")} />
      </View>
    </Page>
  );
}
