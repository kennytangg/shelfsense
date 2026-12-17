import Link from "next/link";
export default function Page() {
  return (
    <div className="space-y-6 text-base leading-6 [&_p]:font-serif [&_p]:leading-7 [&_ol]:font-serif [&_ol]:leading-7 [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4">
      <h1 className="text-[1.75rem] leading-tight tracking-tight">Help</h1>
      <p>
        ShelfSense checks whether a shelf looks Full, Low, or Empty from a
        photo. You upload each photo or take it with <strong>Use camera</strong>
        ; ShelfSense never takes photos by itself. This is one shared store
        workspace. Use the same camera for setup and for checks.
      </p>
      <h2 className="text-lg font-bold leading-6">Start with one shelf</h2>
      <p>
        Two kinds of photo are needed at setup: a photo of the shelf while it is
        empty and a photo of the same shelf fully stocked. Then upload a current
        photo for each check.
      </p>
      <ol className="list-decimal space-y-6 pl-7 [&_li]:pl-2">
        <li>
          Select <Link href="/shelves/new">Add shelf</Link>. Enter a shelf name
          and location so staff know where to go.
        </li>
        <li>
          <strong>Set up shelf</strong> with a photo of that shelf while it is
          empty and a photo of the same shelf fully stocked. This gives the app
          an empty and full baseline. Select the shelf area, then select{" "}
          <strong>Save setup</strong>. Repeat setup if the camera position
          changes. Drag to select an area, or focus the image and use arrow keys
          to move the selection and Shift + arrow keys to resize it. You can
          also select <strong>Use entire image</strong>.
        </li>
        <li>
          Select <strong>Check stock</strong>. Choose a current photo taken from
          the same position and select <strong>Check stock</strong>.
        </li>
        <li>
          Read the result. <strong>Full</strong> means enough of the selected
          area looks occupied. <strong>Low</strong> means it needs replenishing.{" "}
          <strong>Empty</strong> means very little of the area looks occupied.
          Low and Empty create a restocking alert. These are estimates of
          visible coverage, not product counts.
        </li>
        <li>
          Zones that need restocking, and shelves with a photo or setup problem,
          are listed under <Link href="/#alerts">Alerts</Link> on the dashboard
          and counted in the menu. A new alert appears there within a few
          seconds, without reloading. Refill the shelf and use{" "}
          <strong>Check stock</strong> with a new photo. A new Full result
          confirms recovery and clears the alert; a Low or Empty result keeps it
          open.
        </li>
      </ol>
      <h2 className="text-lg font-bold leading-6">Misplaced items</h2>
      <p>
        On a shelf page, under <strong>Product arrangement</strong>, save a
        photo of the shelf fully stocked and correctly arranged. Each later
        check compares the products with it, and a zone where they look out of
        place is listed under <Link href="/#alerts">Alerts</Link> as{" "}
        <strong>Possible misplaced items</strong>. This compares appearance
        only; it does not read labels or barcodes.
      </p>
      <h2 className="text-lg font-bold leading-6">If something goes wrong</h2>
      <p>
        If you see Needs setup, save an empty reference photo first. Not checked
        yet means the shelf needs its first valid photo check. Photo needs
        review means the latest attempt could not give a reliable result; open
        the shelf for the reason and retry. A failed check never confirms a
        refill or removes a restocking task. The previous valid result stays
        visible with its original check time.
      </p>
      <p>
        If the camera moves, open the shelf menu and repeat Set up shelf, then
        check a new photo. Use clear, evenly lit PNG or JPEG photos of the same
        shelf. Uploads must be at most 10 MiB and 20 million pixels.
      </p>
    </div>
  );
}
