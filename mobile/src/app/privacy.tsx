// Privacy, in plain words. Every line here is kept by the code; change one and the other has to change.
import { View } from "react-native";
import { openLink } from "@/ui/Rich";
import { CONTACT, PRIVACY_URL } from "@/ui/about";
import { H2, Link, Page, Txt } from "@/ui/kit";
import { C } from "@/ui/look";
const LINES: [string, string][] = [
  ["What Milo sees", "What you type, say, photograph or add here, and what is in your Aevos account. He can't see your phone's screen or your other apps."],
  ["The AI service", "Milo's answers are written by Claude, an AI service made by Anthropic. When you ask, it gets your question and, as far as the answer needs them: your name, this chat and parts of your other chats, your files, notes, classes and due dates, what Milo remembers about you, and samples of your writing if you gave him some. It isn't used to train AI. Nothing goes there before you say yes."],
  ["Your voice", "Your iPhone turns what you say into words by itself. If it can't, Aevos doesn't listen. The sound isn't kept and isn't sent to anyone. Milo gets only the words. The mic is on only while Aevos shows it is."],
  ["Your account", "Signed in, your chats, files, classes, study sets, notes and dates are kept on our servers, so your phone and your computer have the same ones. No other student can open them."],
  ["Looking around first", "Without an email your chats and files stay on this phone, but some things, like your classes, study sets and what Milo remembers, are kept on our servers without your email."],
  ["Your Mac", "The code that connects your phone and your Mac stays on the two of them. What you ask your Mac to do, and what it answers, goes through your account. Your Mac does only what you start with your own tap, and you can stop it from here."],
  ["School", "Aevos on your phone never asks for your school password. Milo never turns in your work."],
  ["Reports", "When you report a wrong answer, your question, that answer and your note go to the people who make Aevos."],
  ["Never", "No ads, no tracking, and nothing about you is sold."],
  ["Getting rid of it", "In Settings you can delete everything Milo remembers, or your whole account. Deleting your account deletes it from our servers. Only a scrambled mark of your email and how much AI was used stay until the month is over, so a new account doesn't start a new month. What is saved on your Mac stays there until you delete it there."],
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
