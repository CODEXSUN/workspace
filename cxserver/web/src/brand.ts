/** App brand. Name comes from APP_NAME in .env. Replace the files in web/src/public/logo/ to change the logo; paths stay the same. */
export const brand = {
  name: import.meta.env.APP_NAME,
  logoSrc: "/logo/logo.svg",
  logoDarkSrc: "/logo/logo-dark.svg",
} as const;
