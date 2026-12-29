export function getProfileAvatarPresentation(
  avatarUrl: string | null | undefined,
  failedAvatarUrl: string | null,
) {
  const showImage = Boolean(avatarUrl?.trim() && avatarUrl !== failedAvatarUrl);

  return {
    showImage,
    showSilhouette: !showImage,
  };
}
