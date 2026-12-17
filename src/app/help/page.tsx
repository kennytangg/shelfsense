export default function Page() {
  return (
    <div className="space-y-6 text-base leading-7 [&_p]:font-serif [&_ol]:font-serif">
      <h1 className="text-[1.75rem] leading-tight tracking-tight">
        How to use ShelfSense
      </h1>
      <ol className="list-decimal space-y-4 pl-7 [&_li]:pl-2">
        <li>Add a shelf.</li>
        <li>
          Upload two photos, the shelf empty and the shelf full, then draw a box
          around the shelf.
        </li>
        <li>
          Any time you want to know the stock, press{" "}
          <strong>Check stock</strong> and upload a new photo.
        </li>
        <li>
          If it says <strong>Low</strong> or <strong>Empty</strong>, restock and
          check again.
        </li>
      </ol>
      <h2 className="text-lg font-bold leading-6">It got it wrong?</h2>
      <p>
        Take the photo from the same spot as your first two. If the camera has
        moved for good, do setup again.
      </p>
    </div>
  );
}
