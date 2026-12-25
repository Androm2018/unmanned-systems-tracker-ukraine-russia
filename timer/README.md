# UST timer

A small Cloudflare Worker that starts the tracker's daily draft job on time. It publishes nothing.

It needs one secret, `GITHUB_TOKEN`: a fine-grained GitHub token limited to the tracker repository, with Actions set to read and write.
