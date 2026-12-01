using FapQuickView.Service.Extension;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllers();
builder.Services.AddOptions<ExtensionConfig>()
    .BindConfiguration(ExtensionConfig.SectionName)
    .Validate(config => config.IsValid(), "Extension configuration contains an invalid timeout or version.")
    .ValidateOnStart();

var app = builder.Build();
app.MapControllers();
app.Run();
