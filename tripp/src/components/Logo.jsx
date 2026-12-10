// The Tripp icon is decorative next to the app name, so it has an empty alt text.
export default function Logo({ size = 32 }) {
  return <img src="/android-chrome-192x192.png" alt="" width={size} height={size} style={{ width: size, height: size }} />;
}
