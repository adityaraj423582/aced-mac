/** Only Razorpay-hosted HTTPS pages can leave the application through billing IPC. */
export function billingUrl(raw: string) {
  const url = new URL(raw);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !['rzp.io', 'rzp.sh', 'razorpay.com'].includes(url.hostname)
  )
    throw new Error('Unrecognized payment destination. Refresh orders or contact support.');
  return url.href;
}
