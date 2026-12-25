import type { Metadata } from "next";
import LegalPage from "./LegalPage";
import { metaFrom } from "@/lib/meta";
import content from "@/content/cookies.json";
import config from "@/lib/site-config.json";

export const metadata: Metadata = metaFrom(content as never, "/cookies/");

export default function Page() {
  return <LegalPage content={content as never} config={config} current="/cookies/" />;
}
