// Privacy, in plain words. Every line here is kept by the code; change one and the other has to change.
import { View } from "react-native";
import { openLink } from "@/ui/Rich";
import { CONTACT, PRIVACY_URL } from "@/ui/about";
import { H2, Link, Page, Txt } from "@/ui/kit";
import { C } from "@/ui/look";
const LINES: [string, string][] = [
  ["What Milo sees", "Only what you type, say, photograph or add. He can't see your screen or your other apps."],
  ["The AI service", "Your question, the files you add to it and what Milo needs from that chat and your class go to Claude, made by Anthropic, which writes the answer. It isn't used to train AI. Nothing goes until you ask."],
  ["Your voice", "Your phone turns speech into words. The sound is never kept and never sent to us. The mic is on only while Aevos shows it is."],
  ["Your account", "When you're signed in, your chats, files, classes, study sets, notes and dates are kept in your account so your phone and your computer have the same ones. Only you can open them."],
  ["Your Mac", "The code that connects your phone and your Mac stays on the two of them. Your Mac takes only what you start with your own tap, and you can stop it from here."],
  ["School", "Aevos on your phone never asks for your school password. Milo never turns in your work."],
  ["Reports", "When you report a wrong answer, that answer and your note go to the people who make Aevos."],
  ["Never", "No ads, no tracking, and nothing about you is sold."],
  ["Getting rid of it", "Delete one chat, everything Milo remembers, or your whole account in Settings. It goes from our servers too."],
];
export default function Privacy() {
  return (
    <Page id="privacy" title="What goes where" back>
      <View style={{ gap: 20, paddingTop: 16 }}>
        {LINES.map(([h, t]) => <View key={h} style={{ gap: 4 }}><H2>{h}</H2><Txt s={16} lh={24} c={C.text2}>{t}</Txt></View>)}
        {!!PRIVACY_URL && <Link id="privacy-full" label="The whole privacy policy" onPress={() => openLink(PRIVACY_URL)} style={{ paddingHorizontal: 0 }} />}
        {!!CONTACT && <Txt s={15} c={C.text2}>{`Questions: ${CONTACT}`}</Txt>}
      </View>
    </Page>
  );
}
