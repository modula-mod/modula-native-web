// The pinned React Native component subset a contribution may import
// (rn-host-v1 section 2: allowed imports are an allowlist). At build time
// `react-native` is aliased to React Native Web; on iOS the same source
// compiles against the real runtime. Expand this list deliberately, one
// reviewed component at a time — no Linking, no Share, no NativeModules,
// no network, ever.
declare module "react-native" {
  import type { ComponentType, ReactNode } from "react";

  export interface ViewStyle {
    flex?: number;
    flexDirection?: "row" | "column" | "row-reverse" | "column-reverse";
    alignItems?: "flex-start" | "flex-end" | "center" | "stretch" | "baseline";
    justifyContent?: "flex-start" | "flex-end" | "center" | "space-between" | "space-around";
    gap?: number;
    padding?: number;
    paddingVertical?: number;
    paddingHorizontal?: number;
    margin?: number;
    marginVertical?: number;
    marginHorizontal?: number;
    width?: number | string;
    height?: number | string;
    minHeight?: number;
    borderRadius?: number;
    borderWidth?: number;
    borderColor?: string;
    backgroundColor?: string;
    opacity?: number;
  }
  export interface TextStyle extends ViewStyle {
    color?: string;
    fontSize?: number;
    fontWeight?: "400" | "500" | "600" | "700" | "normal" | "bold";
    lineHeight?: number;
    textAlign?: "left" | "center" | "right";
  }
  export type StyleProp<T> = T | false | null | undefined | StyleProp<T>[];

  export const View: ComponentType<{ style?: StyleProp<ViewStyle>; children?: ReactNode }>;
  export const Text: ComponentType<{
    style?: StyleProp<TextStyle>;
    numberOfLines?: number;
    children?: ReactNode;
  }>;
  export const Pressable: ComponentType<{
    style?: StyleProp<ViewStyle>;
    onPress?: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
    children?: ReactNode;
  }>;
  export const ScrollView: ComponentType<{ style?: StyleProp<ViewStyle>; children?: ReactNode }>;
  export const TextInput: ComponentType<{
    style?: StyleProp<TextStyle>;
    value?: string;
    placeholder?: string;
    multiline?: boolean;
    onChangeText?: (text: string) => void;
  }>;
  export const AppRegistry: {
    registerComponent(name: string, factory: () => ComponentType<never>): void;
    runApplication(name: string, options: { rootTag: Element; initialProps?: Record<string, unknown> }): void;
  };
  export const StyleSheet: {
    create<T extends Record<string, ViewStyle | TextStyle>>(styles: T): T;
  };
}
