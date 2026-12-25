import type { Metadata } from "next";
import ContactPage from "./ContactPage";
import { metaFrom } from "@/lib/meta";
import content from "@/content/contact.json";
import config from "@/lib/site-config.json";

export const metadata: Metadata = metaFrom(content, "/contact/");

export default function ContactRoute() {
  return <ContactPage content={content as never} config={config} />;
}
