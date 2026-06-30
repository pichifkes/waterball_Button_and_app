import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'

// HTTPS is enabled because Web Bluetooth (the ESP button boards) is only exposed
// to secure contexts. On a phone over the LAN, plain http:// is not secure, so
// navigator.bluetooth is hidden. The self-signed cert triggers a one-time
// "connection is not private" warning on the phone — tap Advanced → Proceed.
export default defineConfig({
  plugins: [react(), basicSsl()],
  server: { host: true }
})
