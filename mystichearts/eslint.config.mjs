import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  ...nextVitals,
  ...nextTypescript,
  {
    // Static export with images.unoptimized: next/image adds nothing over a plain <img> here.
    rules: { "@next/next/no-img-element": "off" },
  },
  {
    ignores: [".next/**", ".next/dev/**", "next-env.d.ts", "node_modules/**", "out/**"],
  },
];

export default eslintConfig;
