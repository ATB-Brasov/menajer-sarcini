{
  description = "ATBot development environment (Telegram bot + SvelteKit web UI)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs =
    { nixpkgs, ... }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      devShells = forAllSystems (
        pkgs: {
          default = pkgs.mkShell {
            packages = with pkgs; [
              nodejs
              pnpm
              git
              chromium # for Playwright visual checks (system libs needed on NixOS)
            ];

            shellHook = ''
              echo "ATBot dev shell — node $(node --version), pnpm $(pnpm --version)"
            '';
          };
        }
      );
    };
}
