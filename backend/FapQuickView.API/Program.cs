using FapQuickView.Service.Calendar;
using FapQuickView.Service.Extension;

var builder = WebApplication.CreateBuilder(args);
builder.Logging.AddFilter("Microsoft.AspNetCore.Hosting.Diagnostics", LogLevel.Warning);
builder.Services.AddControllers();
builder.Services.AddOptions<ExtensionConfig>()
    .BindConfiguration(ExtensionConfig.SectionName)
    .Validate(config => config.IsValid(), "Extension configuration contains an invalid timeout or version.")
    .ValidateOnStart();
builder.Services.Configure<GoogleCalendarOptions>(builder.Configuration.GetSection("GoogleCalendar"));
builder.Services.AddHttpClient("google-calendar", client =>
{
    client.BaseAddress = new Uri("https://oauth2.googleapis.com/");
    client.Timeout = TimeSpan.FromSeconds(12);
}).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });

var app = builder.Build();
app.MapControllers();
app.Run();
