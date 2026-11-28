import type { Metadata } from "next";
import { PricesForm } from "@/components/todo/prices-form";

export const metadata: Metadata = {
  title: "Prices and names | Mystic Hearts",
  description: "Check the prices and names of every offer.",
  robots: { index: false, follow: false },
};

export default function Prices() {
  return <PricesForm />;
}
