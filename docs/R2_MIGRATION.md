# Moving paid files out of a public R2 bucket

Paid product files must be stored only in the **private** bucket (`R2_PRIVATE_BUCKET`). Customers get them through short-lived signed links, which are issued only after the server checks the purchase. A file in a public bucket can be downloaded by anyone who has its URL. Hiding the URL does not protect it, because links get shared, cached and indexed.

## Who this is for

Follow this guide if any paid deliverable or license document is currently in a public bucket, or is served from a public custom domain or `r2.dev` URL.

## Steps

1. **List the affected files.** In the Cloudflare dashboard, go to R2 → *public bucket* → Objects. Note every paid deliverable and license document.
2. **Copy each file to the private bucket.** Use the same key, or a new key such as `products/<slug>/v1/<file>`.
   - With rclone (an R2 remote configured with the scoped API token):
     `rclone copy r2:PUBLIC_BUCKET/path/file.zip r2:PRIVATE_BUCKET/products/<slug>/v1/`
   - Or download each file from the dashboard and upload it to the private bucket.
3. **Register each copy with its product.** Go to Admin → Products → Edit → *Files*, then **Register an existing file**, and enter the private key. The server checks that the object exists in the private bucket and that its type and size pass the file policy. It then records the file as a verified deliverable.
4. **Remove the old public entry.** If the product still lists an asset that points at the public bucket, click **Remove** next to it. Existing customers are not affected, because downloads always use the private copy registered in step 3.
5. **Test one purchase in Stripe test mode.** Confirm the download works, then confirm the old public URL is no longer listed anywhere.
6. **Delete the public copies.** Once purchases are confirmed working, delete the paid files from the public bucket. If the bucket served only paid files, turn off its public access, custom domain and `r2.dev` URL.
7. **Treat anything already shared as exposed.** If the old public URLs were ever sent to customers or posted anywhere, assume they were copied. For valuable products, consider releasing a new version.

## Checking the result

- Admin → System Health raises a **critical** alert for any published product that has no verified deliverable.
- Admin → Integrations → Cloudflare R2 → **Test connection** confirms the token can reach both buckets.
