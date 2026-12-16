{
  description = "XPilot audio development tools";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { nixpkgs, ... }: {
    devShells.x86_64-linux.audio = let
      pkgs = nixpkgs.legacyPackages.x86_64-linux;
    in pkgs.mkShell { packages = [ pkgs.bun pkgs.ffmpeg-headless ]; };
  };
}
