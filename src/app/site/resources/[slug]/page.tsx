// Posts moved to /resources/blog/<slug>; old links keep working with a permanent redirect.
import { notFound, permanentRedirect } from "next/navigation";
import { post, postUrl } from "../posts";

export default async function OldPost({ params }: { params: Promise<{ slug: string }> }) {
  const p = await post((await params).slug);
  if (!p) notFound();
  permanentRedirect(postUrl(p.slug));
}
