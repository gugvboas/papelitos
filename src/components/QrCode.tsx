import QRCode from 'qrcode'
import { useMemo } from 'react'

/** Gerado no próprio aparelho: o convite não passa por serviço externo. */
export function QrCode({ url }: { url: string }) {
  const { size, path } = useMemo(() => {
    const { modules } = QRCode.create(url, { errorCorrectionLevel: 'M' })
    let d = ''
    for (let y = 0; y < modules.size; y++) {
      for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) d += `M${x} ${y}h1v1h-1z`
    }
    return { size: modules.size, path: d }
  }, [url])
  return (
    <svg className="qr" viewBox={`-4 -4 ${size + 8} ${size + 8}`} role="img" aria-label="QR Code do convite" shapeRendering="crispEdges">
      <rect x="-4" y="-4" width={size + 8} height={size + 8} fill="#fff" />
      <path d={path} fill="#101a3a" />
    </svg>
  )
}
