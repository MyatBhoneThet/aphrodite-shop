import type { Metadata } from "next";
import CategoryCatalogPage from "../../components/CategoryCatalogPage";
import { CATALOG_SECTION_DETAILS } from "../../lib/catalog";

const { title, description } = CATALOG_SECTION_DETAILS["PC Parts"];

export const metadata: Metadata = {
  title: `${title} | Aphrodite Store`,
  description,
};

export default function PcPartsCatalogPage() {
  return <CategoryCatalogPage section="PC Parts" />;
}
