// Signing in later on, or again.
import { View } from "react-native";
import { core } from "@/core";
import { goBack, Page, say, Txt } from "@/ui/kit";
import { C } from "@/ui/look";
import SignIn from "@/ui/SignIn";

export default function Again() {
  const who = core.account.use();
  return (
    <Page id="signin" title={who.state === "again" ? "Sign in again" : "Sign in"} back>
      <View style={{ gap: 18, paddingTop: 14 }}>
        <Txt s={16.5} lh={25} c={C.text2}>{who.state === "again" ? "Your sign-in ended. What is on this phone is still here. Sign in and it's in step with your computer again." : "Use the email you use on your computer and your chats are here. What you did on this phone comes along."}</Txt>
        <SignIn onIn={() => (goBack(), say("You're in"))} />
      </View>
    </Page>
  );
}
